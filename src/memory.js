/**
 * Shared memory manager. Reads hit an in-memory cache; writes go to the cache
 * and then to the active durable backend (Google Drive, Postgres, or local files).
 */

import { WEEKLY_PROMPT, WEEKLY_SECONDS } from "./config.js";
import { isSafeId, newId, nowIso, safeId } from "./ids.js";
import { LocalStore } from "./storage/local.js";

const FOLDERS = {
  conversations: "Conversations",
  indexes: "Indexes and Summaries",
  audio: "Audio Recordings",
  other: "Other Memory Data",
};

export class Memory {
  constructor({ root, local, durable = null } = {}) {
    this.local = local || new LocalStore(root);
    this.durable = durable;
    this.mode = durable?.kind || "temporary";
    this.cache = {
      conversations: new Map(),
      indexes: new Map(),
      summaries: new Map(),
      audioMeta: new Map(),
      audioBytes: new Map(),
      otherJson: new Map(),
      otherText: new Map(),
    };
    this._lock = Promise.resolve();
    this.local.ensureDirs();
  }

  withLock(fn) {
    const run = this._lock.then(fn, fn);
    this._lock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  setDurable(store, mode) {
    this.durable = store;
    this.mode = mode || store?.kind || "temporary";
  }

  backend() {
    return this.durable || this.local;
  }

  async hydrate() {
    this.local.ensureDirs();
    const backend = this.backend();
    await this._hydrateFolder(backend, FOLDERS.conversations, (name, obj) => {
      if (obj && obj.id) this.cache.conversations.set(obj.id, obj);
    }, (name) => name.endsWith(".json"));
    await this._hydrateFolder(backend, FOLDERS.indexes, (name, obj) => {
      if (name.endsWith(".index.json") && obj?.conversation_id) {
        this.cache.indexes.set(obj.conversation_id, obj);
      }
    }, (name) => name.endsWith(".index.json"));
    const summaries = await backend.listFiles(FOLDERS.indexes, (n) => n.endsWith(".summary.md"));
    for (const name of summaries) {
      const buf = backend.readBytes ? await backend.readBytes(FOLDERS.indexes, name) : null;
      if (buf) this.cache.summaries.set(name, buf.toString("utf8"));
      else if (backend.readText) {
        const text = await backend.readText(FOLDERS.indexes, name);
        if (text) this.cache.summaries.set(name, text);
      }
    }
    await this._hydrateFolder(backend, FOLDERS.audio, (name, obj) => {
      if (obj && obj.id) this.cache.audioMeta.set(obj.id, obj);
    }, (name) => name.startsWith("a-") && name.endsWith(".json"));
    const audioFiles = await backend.listFiles(FOLDERS.audio, (n) => !n.endsWith(".json"));
    for (const name of audioFiles) {
      const buf = await backend.readBytes(FOLDERS.audio, name);
      if (buf) this.cache.audioBytes.set(name, buf);
    }
    const prefs = await this._readJson(FOLDERS.other, "preferences.json", {});
    this.cache.otherJson.set("preferences.json", prefs || {});
    const notes = await this._readJson(FOLDERS.other, "learned_notes.json", []);
    this.cache.otherJson.set("learned_notes.json", notes || []);
  }

  async _hydrateFolder(backend, folder, onJson, predicate) {
    let names = [];
    try {
      names = await backend.listFiles(folder, predicate);
    } catch {
      names = await this.local.listFiles(folder, predicate);
    }
    if (!names.length && backend !== this.local) {
      names = await this.local.listFiles(folder, predicate);
    }
    for (const name of names) {
      let obj = null;
      try {
        obj = await backend.readJson(folder, name, null);
      } catch {
        obj = null;
      }
      if (!obj) obj = await this.local.readJson(folder, name, null);
      if (obj) onJson(name, obj);
    }
  }

  async _readJson(folder, filename, fallback) {
    const backend = this.backend();
    try {
      const obj = await backend.readJson(folder, filename, null);
      if (obj != null) return obj;
    } catch {
      /* fall through */
    }
    return this.local.readJson(folder, filename, fallback);
  }

  async _writeJson(folder, filename, obj) {
    await this.local.writeJson(folder, filename, obj);
    if (this.durable) {
      try {
        await this.durable.writeJson(folder, filename, obj);
      } catch (err) {
        this.lastDurableError = String(err.message || err);
      }
    }
  }

  async _writeBytes(folder, filename, buf, mime) {
    await this.local.writeBytes(folder, filename, buf);
    if (this.durable) {
      try {
        await this.durable.writeBytes(folder, filename, buf, mime);
      } catch (err) {
        this.lastDurableError = String(err.message || err);
      }
    }
  }

  async _writeText(folder, filename, text) {
    await this.local.writeText(folder, filename, text);
    if (this.durable) {
      try {
        if (this.durable.writeText) await this.durable.writeText(folder, filename, text);
        else await this.durable.writeBytes(folder, filename, Buffer.from(text, "utf8"), "text/markdown");
      } catch (err) {
        this.lastDurableError = String(err.message || err);
      }
    }
  }

  async _delete(folder, filename) {
    await this.local.deleteFile(folder, filename);
    if (this.durable) {
      try {
        await this.durable.deleteFile(folder, filename);
      } catch (err) {
        this.lastDurableError = String(err.message || err);
      }
    }
  }

  createConversation(title = "New conversation") {
    return this.withLock(async () => {
      let cid = newId("c-");
      while (this.cache.conversations.has(cid)) cid = newId("c-");
      const conv = {
        id: cid,
        title,
        created_at: nowIso(),
        updated_at: nowIso(),
        messages: [],
        save_prompt: null,
        merged_from: [],
        voice_sessions: [],
      };
      this.cache.conversations.set(cid, conv);
      await this._writeJson(FOLDERS.conversations, `${cid}.json`, conv);
      return structuredClone(conv);
    });
  }

  getConversation(cid) {
    if (!isSafeId(cid)) return null;
    const conv = this.cache.conversations.get(cid);
    return conv ? structuredClone(conv) : null;
  }

  saveConversation(conv) {
    return this.withLock(async () => {
      conv.updated_at = nowIso();
      this.cache.conversations.set(conv.id, structuredClone(conv));
      await this._writeJson(FOLDERS.conversations, `${safeId(conv.id)}.json`, conv);
      return structuredClone(conv);
    });
  }

  updateConversation(cid, fn) {
    return this.withLock(async () => {
      const conv = this.getConversation(cid);
      if (!conv) return null;
      fn(conv);
      conv.updated_at = nowIso();
      this.cache.conversations.set(cid, structuredClone(conv));
      await this._writeJson(FOLDERS.conversations, `${safeId(cid)}.json`, conv);
      return structuredClone(conv);
    });
  }

  async addMessage(cid, role, content, source = "text", extra = {}) {
    const msg = { role, content, ts: nowIso(), source, ...extra };
    await this.updateConversation(cid, (conv) => {
      conv.messages.push(msg);
    });
    return msg;
  }

  listConversations() {
    const out = [];
    for (const conv of this.cache.conversations.values()) {
      if (conv.merged_into) continue;
      const idx = this.cache.indexes.get(conv.id) || {};
      out.push({
        id: conv.id,
        title: idx.title || conv.title || "Untitled",
        summary: idx.summary || "",
        created_at: conv.created_at,
        updated_at: conv.updated_at,
        message_count: (conv.messages || []).length,
      });
    }
    out.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    return out;
  }

  allConversations() {
    return [...this.cache.conversations.values()]
      .filter((c) => c && !c.merged_into)
      .map((c) => structuredClone(c));
  }

  deleteConversation(cid) {
    return this.withLock(async () => {
      if (!isSafeId(cid)) return false;
      const existed = this.cache.conversations.has(cid);
      this.cache.conversations.delete(cid);
      this.cache.indexes.delete(cid);
      await this._delete(FOLDERS.conversations, `${cid}.json`);
      await this._delete(FOLDERS.indexes, `${cid}.index.json`);
      await this._delete(FOLDERS.indexes, `${cid}.summary.md`);
      return existed;
    });
  }

  splitConversation(sourceId, fromIndex) {
    return this.withLock(async () => {
      const src = this.getConversation(sourceId);
      if (!src) return null;
      let cid = newId("c-");
      while (this.cache.conversations.has(cid)) cid = newId("c-");
      const cut = Math.max(0, Number(fromIndex) || 0);
      const moving = (src.messages || []).slice(cut);
      const kept = (src.messages || []).slice(0, cut);
      const next = {
        id: cid,
        title: "New conversation",
        created_at: nowIso(),
        updated_at: nowIso(),
        messages: moving.map((m) => ({ ...m, split_from: sourceId })),
        save_prompt: null,
        merged_from: [],
        voice_sessions: [],
        split_from: sourceId,
        linked_from: sourceId,
      };
      src.messages = kept;
      src.split_to = cid;
      src.off_topic_since = null;
      src.off_topic_index = null;
      src.updated_at = nowIso();
      this.cache.conversations.set(sourceId, structuredClone(src));
      this.cache.conversations.set(cid, structuredClone(next));
      await this._writeJson(FOLDERS.conversations, `${sourceId}.json`, src);
      await this._writeJson(FOLDERS.conversations, `${cid}.json`, next);
      return structuredClone(next);
    });
  }

  mergeConversations(sourceId, targetId) {
    return this.withLock(async () => {
      const src = this.getConversation(sourceId);
      const tgt = this.getConversation(targetId);
      if (!src || !tgt || sourceId === targetId) return null;
      const existing = new Set(tgt.messages.map((m) => `${m.ts}|${m.role}|${m.content}`));
      for (const m of src.messages || []) {
        const key = `${m.ts}|${m.role}|${m.content}`;
        if (!existing.has(key)) tgt.messages.push({ ...m, merged_from: sourceId });
      }
      tgt.messages.sort((a, b) => String(a.ts || "").localeCompare(String(b.ts || "")));
      tgt.merged_from = [...(tgt.merged_from || []), sourceId];
      tgt.voice_sessions = [...(tgt.voice_sessions || []), ...(src.voice_sessions || [])];
      tgt.save_prompt = null;
      tgt.updated_at = nowIso();
      src.merged_into = targetId;
      src.save_prompt = null;
      src.updated_at = nowIso();
      this.cache.conversations.set(targetId, structuredClone(tgt));
      this.cache.conversations.set(sourceId, structuredClone(src));
      await this._writeJson(FOLDERS.conversations, `${targetId}.json`, tgt);
      await this._writeJson(FOLDERS.conversations, `${sourceId}.json`, src);
      for (const meta of this.listAudio()) {
        if (meta.conversation_id === sourceId) {
          meta.conversation_id = targetId;
          this.cache.audioMeta.set(meta.id, meta);
          await this._writeJson(FOLDERS.audio, `${meta.id}.json`, meta);
        }
      }
      return structuredClone(tgt);
    });
  }

  saveIndex(cid, data) {
    return this.withLock(async () => {
      this.cache.indexes.set(cid, structuredClone(data));
      await this._writeJson(FOLDERS.indexes, `${safeId(cid)}.index.json`, data);
      const md =
        `# ${data.title || "Untitled"}\n\n` +
        `Conversation ID: ${cid}\n\nUpdated: ${data.updated_at || ""}\n\n` +
        `## Summary\n\n${data.summary || ""}\n\n` +
        `## Keywords\n\n${(data.keywords || []).join(", ")}\n`;
      this.cache.summaries.set(`${cid}.summary.md`, md);
      await this._writeText(FOLDERS.indexes, `${safeId(cid)}.summary.md`, md);
    });
  }

  getIndex(cid) {
    if (!isSafeId(cid)) return null;
    const idx = this.cache.indexes.get(cid);
    return idx ? structuredClone(idx) : null;
  }

  allIndexes() {
    const out = {};
    for (const [id, data] of this.cache.indexes.entries()) out[id] = structuredClone(data);
    return out;
  }

  saveAudio(data, ext, conversationId, transcript = "", duration = null) {
    return this.withLock(async () => {
      const cleanExt = String(ext || "webm").toLowerCase().replace(/[^a-z0-9]/g, "") || "webm";
      const aid = newId("a-");
      const fname = `${aid}.${cleanExt}`;
      const buf = Buffer.from(data);
      this.cache.audioBytes.set(fname, buf);
      await this._writeBytes(FOLDERS.audio, fname, buf, `audio/${cleanExt}`);
      const meta = {
        id: aid,
        file: fname,
        conversation_id: conversationId,
        created_at: nowIso(),
        created_ts: Date.now() / 1000,
        size_bytes: buf.length,
        duration_seconds: duration,
        transcript: transcript || "",
        transcript_source: transcript ? "browser" : "",
        original_deleted: false,
      };
      this.cache.audioMeta.set(aid, meta);
      await this._writeJson(FOLDERS.audio, `${aid}.json`, meta);
      if (conversationId && this.cache.conversations.has(conversationId)) {
        const conv = this.getConversation(conversationId);
        conv.voice_sessions = [...(conv.voice_sessions || []), aid];
        conv.updated_at = nowIso();
        this.cache.conversations.set(conversationId, conv);
        await this._writeJson(FOLDERS.conversations, `${conversationId}.json`, conv);
      }
      return structuredClone(meta);
    });
  }

  getAudioMeta(aid) {
    if (!isSafeId(aid)) return null;
    const meta = this.cache.audioMeta.get(aid);
    return meta ? structuredClone(meta) : null;
  }

  saveAudioMeta(meta) {
    return this.withLock(async () => {
      this.cache.audioMeta.set(meta.id, structuredClone(meta));
      await this._writeJson(FOLDERS.audio, `${safeId(meta.id)}.json`, meta);
    });
  }

  audioFileBytes(aid) {
    const meta = this.getAudioMeta(aid);
    if (!meta || meta.original_deleted) return null;
    const buf = this.cache.audioBytes.get(meta.file);
    return buf ? Buffer.from(buf) : null;
  }

  listAudio() {
    const out = [];
    for (const meta of this.cache.audioMeta.values()) {
      const m = structuredClone(meta);
      m.file_exists = Boolean(this.cache.audioBytes.get(m.file)) && !m.original_deleted;
      out.push(m);
    }
    out.sort((a, b) => (b.created_ts || 0) - (a.created_ts || 0));
    return out;
  }

  deleteAudioOriginal(aid) {
    return this.withLock(async () => {
      const meta = this.getAudioMeta(aid);
      if (!meta) return false;
      const existed = this.cache.audioBytes.has(meta.file);
      this.cache.audioBytes.delete(meta.file);
      await this._delete(FOLDERS.audio, meta.file);
      meta.original_deleted = true;
      meta.original_deleted_at = nowIso();
      this.cache.audioMeta.set(aid, meta);
      await this._writeJson(FOLDERS.audio, `${aid}.json`, meta);
      return existed;
    });
  }

  getPrefs() {
    return structuredClone(this.cache.otherJson.get("preferences.json") || {});
  }

  setPref(key, value) {
    return this.withLock(async () => {
      const prefs = this.getPrefs();
      prefs[key] = value;
      this.cache.otherJson.set("preferences.json", prefs);
      await this._writeJson(FOLDERS.other, "preferences.json", prefs);
      return structuredClone(prefs);
    });
  }

  getNotes() {
    return structuredClone(this.cache.otherJson.get("learned_notes.json") || []);
  }

  addNote(text, conversationId = null) {
    return this.withLock(async () => {
      const notes = this.getNotes();
      const note = {
        id: newId("n-"),
        text: String(text).trim(),
        conversation_id: conversationId,
        created_at: nowIso(),
      };
      notes.push(note);
      this.cache.otherJson.set("learned_notes.json", notes);
      await this._writeJson(FOLDERS.other, "learned_notes.json", notes);
      return note;
    });
  }

  weeklyStatus() {
    const prefs = this.getPrefs();
    const now = Date.now() / 1000;
    let anchor = prefs.weekly_anchor_ts;
    const recordings = this.listAudio().filter((m) => m.file_exists);
    if (anchor == null) {
      anchor = recordings.length ? Math.min(...recordings.map((m) => m.created_ts || now)) : now;
    }
    const elapsed = now - anchor;
    const due = elapsed >= WEEKLY_SECONDS && recordings.length > 0;
    const windowStart = now - WEEKLY_SECONDS;
    const week = recordings.filter((m) => (m.created_ts || 0) >= Math.min(windowStart, anchor));
    return {
      due,
      anchor_ts: anchor,
      next_review_ts: anchor + WEEKLY_SECONDS,
      days_until_next: Math.max(0, Math.round(((anchor + WEEKLY_SECONDS - now) / 86400) * 100) / 100),
      recordings_this_week: week.map((m) => ({
        id: m.id,
        created_at: m.created_at,
        size_bytes: m.size_bytes,
        conversation_id: m.conversation_id,
      })),
      total_recordings: recordings.length,
      total_bytes: recordings.reduce((a, m) => a + (m.size_bytes || 0), 0),
      prompt: WEEKLY_PROMPT,
    };
  }

  async ensureWeeklyAnchor() {
    const prefs = this.getPrefs();
    if (prefs.weekly_anchor_ts == null) {
      const status = this.weeklyStatus();
      await this.setPref("weekly_anchor_ts", status.anchor_ts);
    }
  }

  async weeklyResolve(approve) {
    const deleted = [];
    if (approve) {
      for (const m of this.weeklyStatus().recordings_this_week) {
        if (await this.deleteAudioOriginal(m.id)) deleted.push(m.id);
      }
    }
    await this.setPref("weekly_anchor_ts", Date.now() / 1000);
    await this.setPref("weekly_last_decision", {
      approved: Boolean(approve),
      at: nowIso(),
      deleted,
    });
    return { approved: Boolean(approve), deleted, deleted_count: deleted.length };
  }

  statusPayload() {
    const drive = this.mode === "drive";
    const postgres = this.mode === "postgres";
    return {
      mode: this.mode,
      drive_connected: drive,
      postgres: postgres || this.mode === "postgres",
      label: drive
        ? "Google Drive (JJ Memory/)"
        : postgres
          ? "Postgres fallback"
          : "Temporary storage",
      durable_error: this.lastDurableError || null,
    };
  }
}
