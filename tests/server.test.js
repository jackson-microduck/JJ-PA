import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readNdjson, waitFor, withServer } from "./helpers.js";
import { OfflineProvider } from "../src/ai/provider.js";

describe("express routes", () => {
  let ctx;
  let dogId;
  let newId;

  before(async () => {
    ctx = await withServer({ ai: new OfflineProvider() });
  });

  after(async () => {
    await ctx.close();
  });

  async function chat(message, cid) {
    const r = await fetch(`${ctx.base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, conversation_id: cid, source: "text" }),
    });
    assert.equal(r.status, 200);
    return readNdjson(r);
  }

  it("serves health, UI and static assets with zero env secrets", async () => {
    const health = await fetch(`${ctx.base}/api/health`);
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.ok, true);
    assert.equal(body.app, "JJ-PA");

    const home = await fetch(`${ctx.base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /id="menuBtn"/);
    assert.match(html, /Connect Google Drive/);
    assert.match(html, /data-jj-state="idle"/);

    for (const p of ["/app.js", "/styles.css", "/orb.js", "/voices.js"]) {
      const r = await fetch(`${ctx.base}${p}`);
      assert.equal(r.status, 200, p);
    }
    assert.match(html, /id="voicePicker"/);
  });

  it("reports idle systems and an honest missing-AI notice", async () => {
    const s = await (await fetch(`${ctx.base}/api/status`)).json();
    assert.deepEqual(s.systems, { jj: "idle", finder: "idle", fixie: "idle" });
    assert.equal(s.ai.online, false);
    assert.match(s.ai.message, /GEMINI_API_KEY|GROQ_API_KEY|AI backend/i);
    assert.equal(s.memory.mode, "temporary");
    assert.equal(s.google_configured, false);
  });

  it("saves an offline chat honestly and lets Fixie index it", async () => {
    const created = await (await fetch(`${ctx.base}/api/conversations`, { method: "POST" })).json();
    dogId = created.conversation.id;
    const ev = await chat("I'm thinking about getting a Cockapoo", dogId);
    const done = ev.find((e) => e.type === "done");
    assert.equal(done.offline, false);
    assert.ok(done.reply.trim().length > 0);
    assert.doesNotMatch(done.reply, /AI unavailable/);
    assert.doesNotMatch(done.reply, /\bsir\b/i);
    const idx = await waitFor(async () => {
      const r = await (await fetch(`${ctx.base}/api/conversations/${dogId}`)).json();
      return r.index;
    });
    assert.ok(idx && /Cockapoo/.test(idx.title));
  });

  it("emits Finder save-to-chat and live status over SSE", async () => {
    const received = [];
    const ac = new AbortController();
    const listen = (async () => {
      const r = await fetch(`${ctx.base}/api/events`, { signal: ac.signal });
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let etype = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (line.startsWith("event:")) etype = line.slice(6).trim();
          else if (line.startsWith("data:")) {
            received.push([etype, JSON.parse(line.slice(5).trim())]);
            if (etype === "finder_result") return;
          }
        }
      }
    })();

    await new Promise((r) => setTimeout(r, 150));
    const created = await (await fetch(`${ctx.base}/api/conversations`, { method: "POST" })).json();
    newId = created.conversation.id;
    await chat("Should I get a Micro Bernedoodle instead?", newId);
    try {
      await Promise.race([listen, new Promise((_, rej) => setTimeout(() => rej(new Error("sse timeout")), 10000))]);
    } finally {
      ac.abort();
      await listen.catch(() => {});
    }

    const fr = received.filter(([e]) => e === "finder_result").map(([, d]) => d);
    assert.ok(fr.length, `no finder_result via SSE: ${JSON.stringify(received)}`);
    assert.equal(fr[0].matches[0].id, dogId);
    assert.ok(fr[0].save_prompt);
    assert.doesNotMatch(fr[0].save_prompt.question, /\bsir\b/i);
    assert.match(fr[0].save_prompt.question, /save it there/i);
    assert.equal(fr[0].suggestion, undefined);
    const statuses = received.filter(([e, x]) => e === "status" && x.system).map(([, x]) => [x.system, x.state]);
    assert.ok(statuses.some(([s, st]) => s === "finder" && st === "working"));
    const conv = await (await fetch(`${ctx.base}/api/conversations/${newId}`)).json();
    assert.equal(conv.conversation.save_prompt.status, "pending");
  });

  it("merges into the earlier chat when the user says yes", async () => {
    const ev = await chat("yes", newId);
    const done = ev.find((e) => e.type === "done");
    assert.equal(done.save_resolved.accepted, true);
    assert.equal(done.conversation_id, dogId);
    const tgt = await (await fetch(`${ctx.base}/api/conversations/${dogId}`)).json();
    const texts = tgt.conversation.messages.map((m) => m.content);
    assert.ok(texts.includes("Should I get a Micro Bernedoodle instead?"));
    const ids = (await (await fetch(`${ctx.base}/api/conversations`)).json()).conversations.map((c) => c.id);
    assert.equal(ids.includes(newId), false);
    const idx = await waitFor(async () => {
      const r = await (await fetch(`${ctx.base}/api/conversations/${dogId}`)).json();
      return r.index && /Bernedoodle/.test(r.index.title) ? r.index : null;
    });
    assert.equal(idx.title, "Choosing Between Cockapoo and Micro Bernedoodle");
  });

  it("keeps a new chat when the user declines save-to-chat", async () => {
    const created = await (await fetch(`${ctx.base}/api/conversations`, { method: "POST" })).json();
    const cid = created.conversation.id;
    await chat("Tell me about Labradoodles", cid);
    const conv = await waitFor(async () => {
      const c = (await (await fetch(`${ctx.base}/api/conversations/${cid}`)).json()).conversation;
      return c.save_prompt ? c : null;
    });
    assert.equal(conv.save_prompt.status, "pending");
    const r = await (
      await fetch(`${ctx.base}/api/save-decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: cid, accept: false }),
      })
    ).json();
    assert.equal(r.accepted, false);
    assert.equal(r.conversation_id, cid);
    const after = await (await fetch(`${ctx.base}/api/conversations/${cid}`)).json();
    assert.equal(after.conversation.save_prompt.status, "declined");
    const ids = (await (await fetch(`${ctx.base}/api/conversations`)).json()).conversations.map((c) => c.id);
    assert.ok(ids.includes(cid));
  });

  it("handles audio deletion, weekly cleanup, search and validation", async () => {
    const fd = new FormData();
    fd.append("file", new Blob(["fake-audio-bytes"], { type: "audio/webm" }), "s.webm");
    fd.append("conversation_id", dogId);
    fd.append("transcript", "User: Hey JJ\nJJ: Yes, sir?");
    const uploaded = await (await fetch(`${ctx.base}/api/audio`, { method: "POST", body: fd })).json();
    const aid = uploaded.recording.id;
    const lst = await (await fetch(`${ctx.base}/api/audio`)).json();
    assert.ok(lst.recordings.some((x) => x.id === aid && x.file_exists));
    assert.equal((await fetch(`${ctx.base}/api/audio/${aid}/file`)).status, 200);
    assert.equal((await fetch(`${ctx.base}/api/audio/${aid}`, { method: "DELETE" })).status, 200);
    assert.equal((await fetch(`${ctx.base}/api/audio/${aid}/file`)).status, 404);
    const rec = (await (await fetch(`${ctx.base}/api/audio`)).json()).recordings.find((x) => x.id === aid);
    assert.match(rec.transcript, /Yes, sir\?/);

    const weekly = await (await fetch(`${ctx.base}/api/weekly-cleanup`)).json();
    assert.match(weekly.prompt, /Would you like me to delete/);
    assert.equal((await fetch(`${ctx.base}/api/weekly-cleanup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approve: false }),
    })).status, 200);

    const search = await (
      await fetch(`${ctx.base}/api/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "goldendoodle puppy" }),
      })
    ).json();
    assert.ok(search.results.length);

    assert.equal((await fetch(`${ctx.base}/api/merge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: "nope", target_id: "x" }),
    })).status, 400);
    assert.equal((await fetch(`${ctx.base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "  " }),
    })).status, 400);
  });
});
