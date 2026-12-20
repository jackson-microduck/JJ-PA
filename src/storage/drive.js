/**
 * Google Drive adapter for the JJ Memory folder.
 * Uses Drive API v3 with the drive.file scope (files this app creates).
 * The Drive client is injected so tests can mock the API.
 */

import { Readable } from "node:stream";
import { DRIVE_FOLDER_NAME, MEMORY_SUBDIRS } from "../config.js";

const FOLDER_MIME = "application/vnd.google-apps.folder";

export class GoogleDriveApi {
  constructor(drive) {
    this.drive = drive;
  }

  async findFolder(name, parentId = null) {
    const clauses = [
      `name = '${escapeQuery(name)}'`,
      `mimeType = '${FOLDER_MIME}'`,
      "trashed = false",
    ];
    if (parentId) clauses.push(`'${parentId}' in parents`);
    const res = await this.drive.files.list({
      q: clauses.join(" and "),
      fields: "files(id, name, parents)",
      spaces: "drive",
      pageSize: 10,
    });
    return (res.data.files || [])[0] || null;
  }

  async createFolder(name, parentId = null) {
    const res = await this.drive.files.create({
      requestBody: {
        name,
        mimeType: FOLDER_MIME,
        parents: parentId ? [parentId] : undefined,
      },
      fields: "id, name",
    });
    return res.data;
  }

  async listChildren(folderId) {
    const files = [];
    let pageToken;
    do {
      const res = await this.drive.files.list({
        q: `'${folderId}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, name, mimeType, size, modifiedTime)",
        spaces: "drive",
        pageSize: 100,
        pageToken,
      });
      files.push(...(res.data.files || []));
      pageToken = res.data.nextPageToken;
    } while (pageToken);
    return files;
  }

  async findChild(folderId, name) {
    const res = await this.drive.files.list({
      q: `'${folderId}' in parents and name = '${escapeQuery(name)}' and trashed = false`,
      fields: "files(id, name, mimeType)",
      spaces: "drive",
      pageSize: 5,
    });
    return (res.data.files || [])[0] || null;
  }

  async uploadFile({ name, parentId, mimeType, body, fileId }) {
    const media = {
      mimeType,
      body: Buffer.isBuffer(body) ? Readable.from(body) : Readable.from(Buffer.from(body)),
    };
    if (fileId) {
      const res = await this.drive.files.update({
        fileId,
        media,
        fields: "id, name",
      });
      return res.data;
    }
    const res = await this.drive.files.create({
      requestBody: { name, parents: parentId ? [parentId] : undefined },
      media,
      fields: "id, name",
    });
    return res.data;
  }

  async download(fileId) {
    const res = await this.drive.files.get(
      { fileId, alt: "media" },
      { responseType: "arraybuffer" },
    );
    return Buffer.from(res.data);
  }

  async deleteFile(fileId) {
    await this.drive.files.delete({ fileId });
  }
}

function escapeQuery(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export class DriveStore {
  constructor(api) {
    this.api = api;
    this.kind = "drive";
    this.rootId = null;
    this.folders = {};
    this.fileIds = new Map();
    this.ready = false;
  }

  cacheKey(folder, filename) {
    return `${folder}/${filename}`;
  }

  async ensureLayout() {
    let root = await this.api.findFolder(DRIVE_FOLDER_NAME, null);
    if (!root) root = await this.api.createFolder(DRIVE_FOLDER_NAME, null);
    this.rootId = root.id;
    for (const name of MEMORY_SUBDIRS) {
      let folder = await this.api.findFolder(name, this.rootId);
      if (!folder) folder = await this.api.createFolder(name, this.rootId);
      this.folders[name] = folder.id;
    }
    for (const name of MEMORY_SUBDIRS) {
      const children = await this.api.listChildren(this.folders[name]);
      for (const child of children) {
        if (child.mimeType === FOLDER_MIME) continue;
        this.fileIds.set(this.cacheKey(name, child.name), child.id);
      }
    }
    this.ready = true;
    return {
      rootId: this.rootId,
      folders: { ...this.folders },
    };
  }

  folderId(folder) {
    const id = this.folders[folder];
    if (!id) throw new Error(`Drive folder not ready: ${folder}`);
    return id;
  }

  async writeJson(folder, filename, obj) {
    await this.writeBytes(folder, filename, Buffer.from(JSON.stringify(obj, null, 2), "utf8"), "application/json");
  }

  async writeText(folder, filename, text) {
    await this.writeBytes(folder, filename, Buffer.from(text, "utf8"), "text/markdown");
  }

  async writeBytes(folder, filename, buf, mimeType = "application/octet-stream") {
    const key = this.cacheKey(folder, filename);
    const existing = this.fileIds.get(key) || (await this.api.findChild(this.folderId(folder), filename))?.id;
    const saved = await this.api.uploadFile({
      name: filename,
      parentId: this.folderId(folder),
      mimeType,
      body: Buffer.from(buf),
      fileId: existing || undefined,
    });
    this.fileIds.set(key, saved.id);
  }

  async readJson(folder, filename, fallback = null) {
    const buf = await this.readBytes(folder, filename);
    if (!buf) return fallback;
    try {
      return JSON.parse(buf.toString("utf8"));
    } catch {
      return fallback;
    }
  }

  async readBytes(folder, filename) {
    const key = this.cacheKey(folder, filename);
    let id = this.fileIds.get(key);
    if (!id) {
      const found = await this.api.findChild(this.folderId(folder), filename);
      if (!found) return null;
      id = found.id;
      this.fileIds.set(key, id);
    }
    try {
      return await this.api.download(id);
    } catch {
      return null;
    }
  }

  async exists(folder, filename) {
    const key = this.cacheKey(folder, filename);
    if (this.fileIds.has(key)) return true;
    const found = await this.api.findChild(this.folderId(folder), filename);
    if (found) {
      this.fileIds.set(key, found.id);
      return true;
    }
    return false;
  }

  async deleteFile(folder, filename) {
    const key = this.cacheKey(folder, filename);
    let id = this.fileIds.get(key);
    if (!id) {
      const found = await this.api.findChild(this.folderId(folder), filename);
      id = found?.id;
    }
    if (!id) return false;
    try {
      await this.api.deleteFile(id);
    } catch {
      return false;
    }
    this.fileIds.delete(key);
    return true;
  }

  async listFiles(folder, predicate = () => true) {
    const children = await this.api.listChildren(this.folderId(folder));
    const names = [];
    for (const child of children) {
      if (child.mimeType === FOLDER_MIME) continue;
      this.fileIds.set(this.cacheKey(folder, child.name), child.id);
      if (predicate(child.name)) names.push(child.name);
    }
    return names;
  }
}

/** In-memory Drive API used by automated tests. */
export class MockDriveApi {
  constructor() {
    this.files = new Map();
    this._n = 1;
  }

  _id() {
    return `mock-${this._n++}`;
  }

  async findFolder(name, parentId = null) {
    for (const f of this.files.values()) {
      if (f.mimeType !== FOLDER_MIME || f.name !== name || f.trashed) continue;
      if (parentId && f.parentId !== parentId) continue;
      if (!parentId && f.parentId) continue;
      return { id: f.id, name: f.name };
    }
    return null;
  }

  async createFolder(name, parentId = null) {
    const id = this._id();
    this.files.set(id, { id, name, mimeType: FOLDER_MIME, parentId, body: null, trashed: false });
    return { id, name };
  }

  async listChildren(folderId) {
    return [...this.files.values()]
      .filter((f) => f.parentId === folderId && !f.trashed)
      .map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.body ? f.body.length : 0 }));
  }

  async findChild(folderId, name) {
    for (const f of this.files.values()) {
      if (f.parentId === folderId && f.name === name && !f.trashed) {
        return { id: f.id, name: f.name, mimeType: f.mimeType };
      }
    }
    return null;
  }

  async uploadFile({ name, parentId, mimeType, body, fileId }) {
    const buf = Buffer.from(body);
    if (fileId && this.files.has(fileId)) {
      const f = this.files.get(fileId);
      f.body = buf;
      f.mimeType = mimeType;
      f.name = name;
      return { id: fileId, name };
    }
    const id = this._id();
    this.files.set(id, { id, name, mimeType, parentId, body: buf, trashed: false });
    return { id, name };
  }

  async download(fileId) {
    const f = this.files.get(fileId);
    if (!f || f.trashed || !f.body) throw new Error("not found");
    return Buffer.from(f.body);
  }

  async deleteFile(fileId) {
    const f = this.files.get(fileId);
    if (f) f.trashed = true;
  }
}
