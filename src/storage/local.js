/** Local filesystem store for the JJ Memory folder layout. */

import fs from "node:fs";
import path from "node:path";
import { MEMORY_SUBDIRS } from "../config.js";

export class LocalStore {
  constructor(root) {
    this.root = root;
    this.kind = "local";
  }

  ensureDirs() {
    fs.mkdirSync(this.root, { recursive: true });
    for (const name of MEMORY_SUBDIRS) {
      fs.mkdirSync(path.join(this.root, name), { recursive: true });
    }
  }

  folderPath(folder) {
    return path.join(this.root, folder);
  }

  async writeJson(folder, filename, obj) {
    const dir = this.folderPath(folder);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, filename);
    const tmp = path.join(dir, `.${filename}.${process.pid}.${Date.now()}.tmp`);
    const data = Buffer.from(JSON.stringify(obj, null, 2), "utf8");
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, dest);
  }

  async writeBytes(folder, filename, buf) {
    const dir = this.folderPath(folder);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, filename);
    const tmp = path.join(dir, `.${filename}.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
  }

  async writeText(folder, filename, text) {
    await this.writeBytes(folder, filename, Buffer.from(text, "utf8"));
  }

  async readJson(folder, filename, fallback = null) {
    try {
      const raw = fs.readFileSync(path.join(this.folderPath(folder), filename), "utf8");
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  async readBytes(folder, filename) {
    try {
      return fs.readFileSync(path.join(this.folderPath(folder), filename));
    } catch {
      return null;
    }
  }

  async exists(folder, filename) {
    return fs.existsSync(path.join(this.folderPath(folder), filename));
  }

  async deleteFile(folder, filename) {
    try {
      fs.unlinkSync(path.join(this.folderPath(folder), filename));
      return true;
    } catch {
      return false;
    }
  }

  async listFiles(folder, predicate = () => true) {
    const dir = this.folderPath(folder);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((name) => !name.startsWith(".") && predicate(name));
  }
}
