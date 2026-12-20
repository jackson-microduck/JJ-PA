import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, createRuntime } from "../src/app.js";
import { LocalStore } from "../src/storage/local.js";
import { Memory } from "../src/memory.js";

export function tempDir(prefix = "jj-pa-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeMemory(dir = tempDir()) {
  const local = new LocalStore(dir);
  const memory = new Memory({ root: dir, local });
  return { dir, memory };
}

export async function withServer(options = {}) {
  const dir = options.memoryRoot || tempDir("jj-live-");
  const runtime = await createRuntime({
    memoryRoot: dir,
    skipPostgres: options.skipPostgres !== false && !options.databaseUrl,
    databaseUrl: options.databaseUrl,
    postgres: options.postgres,
    ai: options.ai,
    offTopicMs: options.offTopicMs,
    webSearch: options.webSearch || {
      needsSearch: () => false,
      parseSearchCommand: () => null,
      formatSearchContext: () => "",
      search: async (query) => ({ query, results: [] }),
    },
    tts: options.tts || {
      openStream: async (text, voice) => {
        const { Readable } = await import("node:stream");
        return {
          stream: Readable.from([Buffer.from("ID3pa")]),
          voice: voice || "en-GB-RyanNeural",
          mime: "audio/mpeg",
          close() {},
        };
      },
      synthesize: async (text, voice) => ({
        audio: Buffer.from("ID3pa"),
        voice: voice || "en-GB-RyanNeural",
        mime: "audio/mpeg",
        text,
      }),
    },
  });
  const app = await createApp({ runtime, sessionSecret: "test-session-secret" });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  return {
    dir,
    runtime,
    app,
    server,
    base,
    async close() {
      await runtime.queue.stop();
      await new Promise((resolve) => {
        server.close(resolve);
        if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      });
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function readNdjson(response) {
  const text = await response.text();
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  return last;
}
