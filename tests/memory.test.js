import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeMemory, tempDir } from "./helpers.js";
import { MemoryPostgresStore } from "../src/storage/postgres.js";
import { DriveStore, MockDriveApi } from "../src/storage/drive.js";
import { Memory } from "../src/memory.js";
import { LocalStore } from "../src/storage/local.js";

describe("local memory", () => {
  let dir;
  let memory;

  before(async () => {
    ({ dir, memory } = makeMemory());
    await memory.hydrate();
  });

  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("creates the four JJ Memory folders", () => {
    for (const name of ["Conversations", "Indexes and Summaries", "Audio Recordings", "Other Memory Data"]) {
      assert.equal(fs.statSync(path.join(dir, name)).isDirectory(), true, name);
    }
  });

  it("creates distinct conversations and rejects path traversal", async () => {
    const a = await memory.createConversation();
    const b = await memory.createConversation();
    assert.notEqual(a.id, b.id);
    await memory.addMessage(a.id, "user", "hello");
    await memory.addMessage(b.id, "user", "other");
    assert.equal(memory.getConversation(a.id).messages[0].content, "hello");
    assert.equal(memory.getConversation("../../etc/passwd"), null);
  });

  it("merges conversations and keeps the source archived", async () => {
    const a = await memory.createConversation();
    const b = await memory.createConversation();
    await memory.addMessage(a.id, "user", "cockapoo");
    await memory.addMessage(b.id, "user", "bernedoodle");
    const tgt = await memory.mergeConversations(b.id, a.id);
    assert.deepEqual(tgt.messages.map((m) => m.content), ["cockapoo", "bernedoodle"]);
    assert.equal(memory.getConversation(b.id).merged_into, a.id);
    const listed = memory.listConversations().map((c) => c.id);
    assert.equal(listed.includes(a.id), true);
    assert.equal(listed.includes(b.id), false);
  });

  it("deletes original audio while keeping transcript and summary", async () => {
    const c = await memory.createConversation();
    const meta = await memory.saveAudio(Buffer.from("RIFFfake"), "webm", c.id, "User: hello JJ");
    await memory.saveIndex(c.id, { conversation_id: c.id, title: "T", summary: "S", keywords: [] });
    assert.ok(memory.audioFileBytes(meta.id));
    assert.equal(await memory.deleteAudioOriginal(meta.id), true);
    assert.equal(memory.audioFileBytes(meta.id), null);
    const kept = memory.getAudioMeta(meta.id);
    assert.equal(kept.transcript, "User: hello JJ");
    assert.equal(kept.original_deleted, true);
    assert.equal(memory.getIndex(c.id).summary, "S");
  });

  it("never deletes weekly audio without approval", async () => {
    const meta = await memory.saveAudio(Buffer.from("abc"), "webm", null, "t");
    let st = memory.weeklyStatus();
    assert.equal(st.due, false);
    await memory.setPref("weekly_anchor_ts", Date.now() / 1000 - 8 * 86400);
    st = memory.weeklyStatus();
    assert.equal(st.due, true);
    assert.ok(memory.audioFileBytes(meta.id));
    const declined = await memory.weeklyResolve(false);
    assert.deepEqual(declined.deleted, []);
    assert.ok(memory.audioFileBytes(meta.id));
    await memory.setPref("weekly_anchor_ts", Date.now() / 1000 - 8 * 86400);
    const approved = await memory.weeklyResolve(true);
    assert.ok(approved.deleted.includes(meta.id));
    assert.equal(memory.audioFileBytes(meta.id), null);
    assert.equal(memory.getAudioMeta(meta.id).transcript, "t");
    assert.doesNotMatch(st.prompt, /\bsir\b/i);
  });
});

describe("postgres fallback storage", () => {
  it("persists conversations and audio through the Postgres adapter contract", async () => {
    const dir = tempDir("jj-pg-");
    const pg = new MemoryPostgresStore();
    const memory = new Memory({ root: dir, local: new LocalStore(dir), durable: pg });
    memory.setDurable(pg, "postgres");
    await memory.hydrate();
    const conv = await memory.createConversation();
    await memory.addMessage(conv.id, "user", "stored in postgres");
    const meta = await memory.saveAudio(Buffer.from("audio-bytes"), "webm", conv.id, "transcript");
    assert.equal(memory.statusPayload().mode, "postgres");
    assert.equal(memory.statusPayload().label, "Postgres fallback");

    const reloaded = new Memory({ root: tempDir("jj-pg-reload-"), local: new LocalStore(tempDir("jj-pg-local-")), durable: pg });
    reloaded.setDurable(pg, "postgres");
    await reloaded.hydrate();
    assert.equal(reloaded.getConversation(conv.id).messages[0].content, "stored in postgres");
    assert.equal(reloaded.getAudioMeta(meta.id).transcript, "transcript");
    assert.ok(reloaded.audioFileBytes(meta.id));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("boots with zero env vars using temporary local storage", async () => {
    const { memory } = makeMemory();
    await memory.hydrate();
    assert.equal(memory.statusPayload().mode, "temporary");
    assert.match(memory.statusPayload().label, /Temporary/);
  });
});

describe("google drive storage adapter", () => {
  it("creates JJ Memory folders and round-trips files with a mocked Drive API", async () => {
    const api = new MockDriveApi();
    const drive = new DriveStore(api);
    const layout = await drive.ensureLayout();
    assert.ok(layout.rootId);
    for (const name of ["Conversations", "Indexes and Summaries", "Audio Recordings", "Other Memory Data"]) {
      assert.ok(layout.folders[name], name);
    }
    const root = await api.findFolder("JJ Memory");
    assert.ok(root);

    const dir = tempDir("jj-drive-");
    const memory = new Memory({ root: dir, local: new LocalStore(dir), durable: drive });
    memory.setDurable(drive, "drive");
    await memory.hydrate();
    const conv = await memory.createConversation();
    await memory.addMessage(conv.id, "user", "hello from drive");
    await memory.saveIndex(conv.id, {
      conversation_id: conv.id,
      title: "Drive Chat",
      summary: "A chat stored on Drive",
      keywords: ["drive"],
    });
    const audio = await memory.saveAudio(Buffer.from("voice"), "webm", conv.id, "User: hi");
    assert.equal(memory.statusPayload().label, "Google Drive (JJ Memory/)");

    const listed = await drive.listFiles("Conversations", (n) => n.endsWith(".json"));
    assert.ok(listed.includes(`${conv.id}.json`));
    const remote = await drive.readJson("Conversations", `${conv.id}.json`);
    assert.equal(remote.messages[0].content, "hello from drive");
    const remoteAudio = await drive.readBytes("Audio Recordings", audio.file);
    assert.equal(remoteAudio.toString(), "voice");

    const again = new DriveStore(api);
    await again.ensureLayout();
    const hydrated = new Memory({ root: tempDir("jj-drive-2-"), local: new LocalStore(tempDir("jj-drive-local-")), durable: again });
    hydrated.setDurable(again, "drive");
    await hydrated.hydrate();
    assert.equal(hydrated.getConversation(conv.id).messages[0].content, "hello from drive");
    assert.equal(hydrated.getIndex(conv.id).title, "Drive Chat");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
