import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FreeAIProvider } from "../src/ai/free.js";
import { tryMath } from "../src/ai/builtin.js";
import { needsWebSearch } from "../src/websearch.js";
import { readNdjson, withServer } from "./helpers.js";

describe("free no-key AI", () => {
  it("falls back to the built-in responder when every cloud backend fails", async () => {
    const ai = new FreeAIProvider({
      fetchImpl: async () => ({ ok: false, status: 429, text: async () => "rate", headers: new Headers() }),
      builtinFetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    const reply = await ai.chat([{ role: "user", content: "Hello JJ, what is 12 times 7?" }]);
    assert.match(reply, /84/);
    assert.equal((await ai.status()).online, true);
  });

  it("solves maths and skips web search for arithmetic", () => {
    assert.match(tryMath("twelve times seven"), /84/);
    assert.equal(needsWebSearch("Hello JJ, what is 12 times 7?"), false);
    assert.equal(needsWebSearch("What is the capital of France?"), true);
  });

  it("answers chat without API keys and hides developer setup banners", async () => {
    const ctx = await withServer({
      ai: new FreeAIProvider({ fetchImpl: async () => { throw new Error("offline"); }, builtinFetch: async () => { throw new Error("offline"); } }),
    });
    try {
      const st = await (await fetch(ctx.base + "/api/status")).json();
      assert.equal(st.ai.online, true);
      assert.equal(st.setup.google, null);
      const r = await fetch(ctx.base + "/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "what is 12 times 7?" }) });
      const done = (await readNdjson(r)).find((e) => e.type === "done");
      assert.match(done.reply, /84/);
      assert.equal((await fetch(ctx.base + "/api/nope")).status, 404);
    } finally {
      await ctx.close();
    }
  });
});
