/**
 * Free, no-API-key cloud AI for JJ.
 * Primary: OVHcloud AI Endpoints anonymous tier (OpenAI-compatible, verified working Dec 2026).
 * Secondary: Pollinations text API (anonymous), kept in case it recovers.
 * Last resort: JJ's built-in responder (maths, date/time, small talk, memory, Wikipedia facts).
 */

import { builtinReply } from "./builtin.js";

export const OVH_BASE = "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1";
const OVH_CHAT = OVH_BASE + "/chat/completions";

export const FREE_BACKENDS = [
  { id: "ovh-gptoss", label: "GPT-OSS 120B", url: OVH_CHAT, model: "gpt-oss-120b" },
  { id: "ovh-deepseek", label: "DeepSeek V4.1 Flash", url: OVH_CHAT, model: "DeepSeek-V4.1-Flash-1017" },
  { id: "ovh-qwen36", label: "Qwen 3.6 35B", url: OVH_CHAT, model: "qwen3.6-35b-a3b" },
  { id: "ovh-mistral", label: "Mistral Small 3.2", url: OVH_CHAT, model: "Mistral-Small-3.2-24B-Instruct-2506" },
  { id: "ovh-llama", label: "Llama 3.3 70B", url: OVH_CHAT, model: "Meta-Llama-3_3-70B-Instruct" },
  { id: "ovh-qwen35", label: "Qwen 3.5 9B", url: OVH_CHAT, model: "Qwen3.5-9B" },
  { id: "ovh-nemotron", label: "Nemotron Nano 30B", url: OVH_CHAT, model: "nemotron3-nano-30b" },
];

const COOLDOWN_MS = 20_000;
const FIRST_TOKEN_TIMEOUT_MS = 6_000;
const TOTAL_TIMEOUT_MS = 60_000;

function looksBroken(text) {
  const t = String(text || "").trim();
  if (!t) return true;
  if (/^\{"success":\s*false/.test(t)) return true;
  return false;
}

async function readOpenAIStream(response, onPiece, timeoutCtl) {
  const ctype = response.headers.get("content-type") || "";
  if (/application\/json/i.test(ctype) && !/event-stream/i.test(ctype)) {
    const text = await response.text();
    try {
      const obj = JSON.parse(text);
      const content = obj?.choices?.[0]?.message?.content;
      if (content) { timeoutCtl.gotToken(); onPiece(content); }
    } catch { /* ignore */ }
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let raw = "";
  const handle = (line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const obj = JSON.parse(payload);
      const piece = obj?.choices?.[0]?.delta?.content ?? obj?.choices?.[0]?.message?.content;
      if (piece) { timeoutCtl.gotToken(); onPiece(piece); }
    } catch { /* ignore malformed chunk */ }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    raw += chunk;
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      handle(buf.slice(0, idx).replace(/\r$/, ""));
      buf = buf.slice(idx + 1);
    }
  }
  if (buf.trim()) handle(buf.trim());
  if (!raw.includes("data:") && raw.trim().startsWith("{")) {
    try {
      const obj = JSON.parse(raw);
      const content = obj?.choices?.[0]?.message?.content;
      if (content) onPiece(content);
    } catch { /* ignore */ }
  }
}

/** Streams from one OpenAI-compatible backend. Throws on HTTP errors, timeouts or empty output. */
async function* streamBackend(backend, messages, fetchImpl, opts = {}) {
  const ctl = new AbortController();
  let timedOut = false;
  const firstTimer = setTimeout(() => { timedOut = true; ctl.abort(); }, opts.firstTokenTimeoutMs || FIRST_TOKEN_TIMEOUT_MS);
  const totalTimer = setTimeout(() => { timedOut = true; ctl.abort(); }, opts.totalTimeoutMs || TOTAL_TIMEOUT_MS);
  const timeoutCtl = { gotToken() { clearTimeout(firstTimer); } };
  const queue = [];
  let done = false;
  let error = null;
  let wake = null;
  const notify = () => { if (wake) { const w = wake; wake = null; w(); } };

  (async () => {
    try {
      const r = await fetchImpl(backend.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream, application/json" },
        body: JSON.stringify({
          model: backend.model,
          messages,
          stream: true,
          temperature: 0.6,
          max_tokens: opts.maxTokens || 700,
        }),
        signal: ctl.signal,
      });
      if (!r.ok) {
        const body = await r.text().catch(() => "");
        const err = new Error(backend.id + " HTTP " + r.status + (r.status === 429 ? " (rate limited)" : "") + ": " + body.slice(0, 120));
        err.status = r.status;
        throw err;
      }
      await readOpenAIStream(r, (piece) => { queue.push(piece); notify(); }, timeoutCtl);
    } catch (err) {
      error = timedOut ? new Error(backend.id + " timed out") : err;
    } finally {
      done = true;
      clearTimeout(firstTimer);
      clearTimeout(totalTimer);
      notify();
    }
  })();

  let emitted = 0;
  let pending = "";
  let inThink = false;
  try {
    while (true) {
      if (queue.length) {
        pending += queue.shift();
        let out = "";
        let rest = pending;
        for (;;) {
          if (inThink) {
            const end = rest.indexOf("</think>");
            if (end < 0) { rest = ""; break; }
            rest = rest.slice(end + 8);
            inThink = false;
            continue;
          }
          const start = rest.indexOf("<think>");
          if (start < 0) {
            const lt = rest.lastIndexOf("<");
            const cut = lt >= 0 && lt >= rest.length - 7 ? lt : rest.length;
            out += rest.slice(0, cut);
            rest = rest.slice(cut);
            break;
          }
          out += rest.slice(0, start);
          rest = rest.slice(start + 7);
          inThink = true;
        }
        pending = rest;
        out = out.replace(/<\|[^|]*\|>/g, "");
        if (out) {
          if (emitted === 0) out = out.replace(/^\s+/, "");
          if (out) { emitted += out.length; yield out; }
        }
        continue;
      }
      if (done) break;
      await new Promise((r) => { wake = r; });
    }
    if (pending && !inThink) {
      const tail = pending.replace(/<\|[^|]*\|>/g, "");
      if (tail.trim()) { emitted += tail.length; yield tail; }
    }
    if (error && emitted === 0) throw error;
    if (emitted === 0) throw new Error(backend.id + " returned no text");
  } finally {
    ctl.abort();
  }
}

export class FreeAIProvider {
  constructor(options = {}) {
    this.name = "free";
    this.fetch = options.fetchImpl || fetch;
    this.backends = options.backends || FREE_BACKENDS;
    this.cooldown = new Map();
    this.lastGood = null;
    this.notesProvider = options.notesProvider || (() => []);
    this.builtinFetch = options.builtinFetch || fetch;
    this.backendOpts = options.backendOpts || {};
    this.lastErrors = [];
    this.builtinUsed = 0;
  }

  setNotesProvider(fn) { this.notesProvider = fn; }

  ordered() {
    const now = Date.now();
    const ready = [];
    const cooling = [];
    for (const b of this.backends) {
      if ((this.cooldown.get(b.id) || 0) > now) cooling.push(b);
      else ready.push(b);
    }
    if (this.lastGood) ready.sort((a, b) => (a.id === this.lastGood ? -1 : b.id === this.lastGood ? 1 : 0));
    return [...ready, ...cooling];
  }

  async status() {
    const label = this.backends.find((b) => b.id === this.lastGood)?.label;
    return {
      online: true,
      reachable: true,
      provider: "free",
      model: label || "GPT-OSS 120B",
      models: this.backends.map((b) => b.model),
      message: "AI ready: free cloud AI" + (label ? " (" + label + ")" : "") + " with automatic fallback. No API key needed.",
      free: true,
    };
  }

  async isOnline() { return true; }

  markFailure(b, err) {
    const status = err?.status;
    const ms = status === 429 ? COOLDOWN_MS : /timed out/.test(String(err?.message)) ? 20_000 : 15_000;
    this.cooldown.set(b.id, Date.now() + ms);
    if (this.lastGood === b.id) this.lastGood = null;
  }

  async *chatStream(messages, opts = {}) {
    const errors = [];
    for (const b of this.ordered()) {
      let started = false;
      let collected = "";
      try {
        for await (const piece of streamBackend(b, messages, this.fetch, { ...this.backendOpts, ...opts })) {
          collected += piece;
          started = true;
          yield piece;
        }
        if (started && !looksBroken(collected)) {
          this.lastGood = b.id;
          this.cooldown.delete(b.id);
          return;
        }
        throw new Error(b.id + " returned an unusable reply");
      } catch (err) {
        errors.push(String(err.message || err));
        this.markFailure(b, err);
        if (started) return; // partial reply already delivered; don't duplicate
      }
    }
    this.lastErrors = errors;
    this.builtinUsed++;
    let notes = [];
    try { notes = this.notesProvider() || []; } catch { notes = []; }
    yield await builtinReply(messages, { notes, fetchImpl: this.builtinFetch });
  }

  async chat(messages, opts) {
    let out = "";
    for await (const piece of this.chatStream(messages, opts)) out += piece;
    return out.trim();
  }

  async generate(prompt) {
    return this.chat([{ role: "user", content: String(prompt || "") }], { maxTokens: 400 });
  }
}

/** Try configured key-based providers first (if any), then the free no-key chain. */
export class ChainProvider {
  constructor(providers) {
    this.providers = providers.filter(Boolean);
    this.free = this.providers.find((p) => p instanceof FreeAIProvider) || null;
    this.name = this.providers[0]?.name || "free";
  }

  setNotesProvider(fn) { this.free?.setNotesProvider(fn); }

  async status() {
    for (const p of this.providers) {
      if (p instanceof FreeAIProvider) return p.status();
      try {
        const st = await p.status();
        if (st.online) return st;
      } catch { /* try next */ }
    }
    return this.providers[this.providers.length - 1].status();
  }

  async isOnline() { return (await this.status()).online; }

  async *chatStream(messages) {
    for (const p of this.providers) {
      let started = false;
      try {
        if (!(p instanceof FreeAIProvider)) {
          const st = await p.status();
          if (!st.online) continue;
        }
        for await (const piece of p.chatStream(messages)) {
          started = true;
          yield piece;
        }
        if (started) return;
      } catch {
        if (started) return;
      }
    }
  }

  async chat(messages) {
    let out = "";
    for await (const piece of this.chatStream(messages)) out += piece;
    return out;
  }

  async generate(prompt) {
    return this.chat([{ role: "user", content: String(prompt || "") }]);
  }
}
