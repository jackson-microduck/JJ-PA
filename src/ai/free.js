/**
 * Free, no-API-key cloud AI for JJ.
 * Primary: OVHcloud AI Endpoints anonymous tier (OpenAI-compatible, verified working Dec 2026).
 * Secondary: Pollinations text API (anonymous), kept in case it recovers.
 * Last resort: JJ's built-in responder (maths, date/time, small talk, memory, Wikipedia facts).
 */

import { builtinReply } from "./builtin.js";

export const OVH_BASE = "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1";
const OVH_CHAT = OVH_BASE + "/chat/completions";

const KILO_CHAT = "https://api.kilo.ai/api/openrouter/chat/completions";
const NO_REASONING = { reasoning: { enabled: false } };

// Independent hosts are interleaved so that when one host rate-limits (HTTP 429)
// JJ's server IP, the very next attempt goes to a completely different host.
export const FREE_BACKENDS = [
  { id: "kilo-lightning", host: "kilo", label: "Nemotron 3.5 Lightning", url: KILO_CHAT, model: "nvidia/nemotron-3.5-lightning:free", extra: NO_REASONING },
  { id: "ovh-gptoss", host: "ovh", label: "GPT-OSS 120B", url: OVH_CHAT, model: "gpt-oss-120b" },
  { id: "kilo-auto", host: "kilo", label: "Kilo Auto Free", url: KILO_CHAT, model: "kilo-auto/free" },
  { id: "ovh-deepseek", host: "ovh", label: "DeepSeek V4.1 Flash", url: OVH_CHAT, model: "DeepSeek-V4.1-Flash-1017" },
  { id: "kilo-super", host: "kilo", label: "Nemotron 3.5 Super", url: KILO_CHAT, model: "nvidia/nemotron-3.5-super-vl:free", extra: NO_REASONING },
  { id: "ovh-qwen36", host: "ovh", label: "Qwen 3.6 35B", url: OVH_CHAT, model: "qwen3.6-35b-a3b" },
  { id: "kilo-lfm", host: "kilo", label: "LFM 3 1.7B", url: KILO_CHAT, model: "liquid/lfm-3-1.7b:free" },
  { id: "ovh-mistral", host: "ovh", label: "Mistral Small 3.2", url: OVH_CHAT, model: "Mistral-Small-3.2-24B-Instruct-2506" },
  { id: "kilo-solar", host: "kilo", label: "Solar Mini", url: KILO_CHAT, model: "upstage/solar-mini-4-5-free" },
  { id: "ovh-llama", host: "ovh", label: "Llama 3.3 70B", url: OVH_CHAT, model: "Meta-Llama-3_3-70B-Instruct" },
  { id: "ovh-qwen35", host: "ovh", label: "Qwen 3.5 9B", url: OVH_CHAT, model: "Qwen3.5-9B" },
  { id: "ovh-nemotron", host: "ovh", label: "Nemotron Nano 30B", url: OVH_CHAT, model: "nemotron3-nano-30b" },
];

const COOLDOWN_MS = 20_000;
export const FIRST_TOKEN_TIMEOUT_MS = 5_000;
export const HEDGE_DELAY_MS = 900;
const TOTAL_TIMEOUT_MS = 45_000;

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
          ...(backend.extra || {}),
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

/** Race two independent hosts: start the second after hedgeDelayMs if the first has no token yet. */
async function raceFirstToken(first, second, messages, fetchImpl, opts = {}) {
  const hedgeMs = opts.hedgeDelayMs ?? HEDGE_DELAY_MS;
  const start = (b) => {
    const it = streamBackend(b, messages, fetchImpl, opts);
    return { b, it, p: it.next().then((r) => ({ b, it, r }), (e) => ({ b, it, e })) };
  };
  const a = start(first);
  const hedge = new Promise((resolve) => setTimeout(() => resolve(null), hedgeMs));
  const early = await Promise.race([a.p, hedge]);
  if (early && !early.e && early.r && !early.r.done) {
    return { winner: { b: early.b, it: early.it }, firstValue: early.r.value };
  }
  const b = start(second);
  const winner = await Promise.any([
    (early ? Promise.resolve(early) : a.p).then((x) => {
      if (x.e) throw x.e;
      if (!x.r || x.r.done) throw new Error(x.b.id + " returned no text");
      return x;
    }),
    b.p.then((x) => {
      if (x.e) throw x.e;
      if (!x.r || x.r.done) throw new Error(x.b.id + " returned no text");
      return x;
    }),
  ]).catch(async (err) => {
    const fails = [];
    const ax = early || await a.p;
    const bx = await b.p;
    if (ax.e || !ax.r || ax.r.done) fails.push({ b: a.b, e: ax.e || new Error(a.b.id + " returned no text") });
    if (bx.e || !bx.r || bx.r.done) fails.push({ b: b.b, e: bx.e || new Error(b.b.id + " returned no text") });
    const wrapped = new Error(String(err?.message || err || "hedge failed"));
    wrapped.multi = fails;
    throw wrapped;
  });
  return { winner: { b: winner.b, it: winner.it }, firstValue: winner.r.value };
}

export class FreeAIProvider {
  constructor(options = {}) {
    this.name = "free";
    this.fetch = options.fetchImpl || fetch;
    this.backends = options.backends || FREE_BACKENDS;
    this.cooldown = new Map();
    this.hostCooldown = new Map();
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
      if ((this.cooldown.get(b.id) || 0) > now || (this.hostCooldown.get(b.host) || 0) > now) cooling.push(b);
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
    // A 429/5xx is usually host-wide (shared IP limit): pause that whole host briefly
    // so the next request goes straight to the other independent host.
    // Keep other models on the same host available; only the failed model cools down.
    if (this.lastGood === b.id) this.lastGood = null;
  }

  async *chatStream(messages, opts = {}) {
    const errors = [];
    const hostFails = new Map(); const failHost = (h) => { if (!h) return; hostFails.set(h, (hostFails.get(h) || 0) + 1); }; const hostSkipped = (h) => Boolean(h && (hostFails.get(h) || 0) >= 3);
    const deadline = Date.now() + 28_000;
    const list = this.ordered();
    const tried = new Set();
    // Fast hedged race between the top two independent hosts (cuts tail TTFT dramatically).
    if (list.length >= 2 && opts.hedge !== false) {
      const first = list[0];
      const second = list.find((x) => x.host && x.host !== first.host);
      if (second) {
        tried.add(first.id);
        try {
          const { winner, firstValue } = await raceFirstToken(first, second, messages, this.fetch, { ...this.backendOpts, ...opts });
          tried.add(winner.b.id);
          let collected = firstValue;
          yield firstValue;
          for await (const piece of winner.it) {
            collected += piece;
            yield piece;
          }
          if (!looksBroken(collected)) {
            this.lastGood = winner.b.id;
            this.cooldown.delete(winner.b.id);
            return;
          }
        } catch (err) {
          if (err?.multi) {
            for (const x of err.multi) {
              tried.add(x.b.id);
              errors.push(String(x.e.message || x.e));
              this.markFailure(x.b, x.e);
              if (x.b.host && (x.e?.status === 429 || x.e?.status >= 500)) failHost(x.b.host);
            }
          } else {
            errors.push(String(err.message || err));
            this.markFailure(first, err);
          }
        }
      }
    }
    for (const b of list) {
      if (tried.has(b.id)) continue;
      if (hostSkipped(b.host)) continue;
      if (Date.now() > deadline && errors.length) break;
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
        if (b.host && (err?.status === 429 || err?.status >= 500)) failHost(b.host);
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
