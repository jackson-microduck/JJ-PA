/**
 * Auto-select an AI backend. Optional keys: Gemini → Groq → remote Ollama.
 * Always ends with the free no-key cloud chain, so no API key is ever required.
 */

import { env, geminiModel, groqModel, ollamaModel, ollamaUrl } from "../config.js";
import { ChainProvider, FreeAIProvider } from "./free.js";

const SETUP_MESSAGE =
  "No AI backend is configured yet. Add a free GEMINI_API_KEY or GROQ_API_KEY in the Render Environment Variables (or set OLLAMA_URL to a remote Ollama), then restart the service. Your conversations are still saved, and Finder and Fixie will keep organising them.";

export function selectedProviderName() {
  if (env("GEMINI_API_KEY")) return "gemini";
  if (env("GROQ_API_KEY")) return "groq";
  if (env("OLLAMA_URL")) return "ollama";
  return null;
}

export class OfflineProvider {
  constructor(message = SETUP_MESSAGE) {
    this.name = "none";
    this.message = message;
  }

  async status() {
    return {
      online: false,
      reachable: false,
      provider: "none",
      model: null,
      models: [],
      message: this.message,
    };
  }

  async isOnline() {
    return false;
  }

  async *chatStream() {
    throw new Error(this.message);
  }

  async chat() {
    throw new Error(this.message);
  }

  async generate() {
    throw new Error(this.message);
  }
}

function toGeminiContents(messages) {
  const contents = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    const role = m.role === "assistant" ? "model" : "user";
    const text = String(m.content || "");
    if (!text) continue;
    if (contents.length && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += `\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  if (!contents.length) contents.push({ role: "user", parts: [{ text: "Hello" }] });
  if (contents[0].role !== "user") contents.unshift({ role: "user", parts: [{ text: "(continue)" }] });
  return contents;
}

function systemText(messages) {
  return messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
}

async function readSseLines(response, onData) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (line.startsWith("data:")) {
        const payload = line.slice(5).trim();
        if (payload && payload !== "[DONE]") onData(payload);
      }
    }
  }
}

export class GeminiProvider {
  constructor(apiKey, model = geminiModel(), fetchImpl = fetch) {
    this.name = "gemini";
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = fetchImpl;
  }

  endpoint(method) {
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:${method}`;
  }

  async status() {
    try {
      const r = await this.fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}?key=${encodeURIComponent(this.apiKey)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (!r.ok) {
        const body = await r.text();
        return {
          online: false,
          reachable: true,
          provider: "gemini",
          model: this.model,
          models: [this.model],
          message: `Gemini rejected the request (${r.status}). Check GEMINI_API_KEY. ${body.slice(0, 180)}`,
        };
      }
      return {
        online: true,
        reachable: true,
        provider: "gemini",
        model: this.model,
        models: [this.model],
        message: `AI ready: ${this.model} (via Google Gemini).`,
      };
    } catch (err) {
      return {
        online: false,
        reachable: false,
        provider: "gemini",
        model: this.model,
        models: [this.model],
        message: `Gemini could not be reached: ${err.message}`,
      };
    }
  }

  async isOnline() {
    return (await this.status()).online;
  }

  async *chatStream(messages) {
    const body = {
      systemInstruction: { parts: [{ text: systemText(messages) || "You are JJ." }] },
      contents: toGeminiContents(messages),
      generationConfig: { temperature: 0.7 },
    };
    const r = await this.fetch(`${this.endpoint("streamGenerateContent")}?alt=sse&key=${encodeURIComponent(this.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`Gemini error ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const pieces = [];
    await readSseLines(r, (payload) => {
      try {
        const obj = JSON.parse(payload);
        const parts = obj?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) if (p.text) pieces.push(p.text);
      } catch {
        /* ignore malformed chunk */
      }
    });
    for (const piece of pieces) yield piece;
  }

  async chat(messages) {
    let out = "";
    for await (const piece of this.chatStream(messages)) out += piece;
    return out;
  }

  async generate(prompt) {
    const r = await this.fetch(`${this.endpoint("generateContent")}?key=${encodeURIComponent(this.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) throw new Error(`Gemini generate error ${r.status}`);
    const obj = await r.json();
    return (obj?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  }
}

export class GroqProvider {
  constructor(apiKey, model = groqModel(), fetchImpl = fetch) {
    this.name = "groq";
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = fetchImpl;
    this.base = "https://api.groq.com/openai/v1";
  }

  headers() {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  async status() {
    try {
      const r = await this.fetch(`${this.base}/models`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) {
        return {
          online: false,
          reachable: true,
          provider: "groq",
          model: this.model,
          models: [this.model],
          message: `Groq rejected the request (${r.status}). Check GROQ_API_KEY.`,
        };
      }
      return {
        online: true,
        reachable: true,
        provider: "groq",
        model: this.model,
        models: [this.model],
        message: `AI ready: ${this.model} (via Groq).`,
      };
    } catch (err) {
      return {
        online: false,
        reachable: false,
        provider: "groq",
        model: this.model,
        models: [this.model],
        message: `Groq could not be reached: ${err.message}`,
      };
    }
  }

  async isOnline() {
    return (await this.status()).online;
  }

  async *chatStream(messages) {
    const r = await this.fetch(`${this.base}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ model: this.model, messages, stream: true, temperature: 0.7 }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`Groq error ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const pieces = [];
    await readSseLines(r, (payload) => {
      try {
        const obj = JSON.parse(payload);
        const piece = obj?.choices?.[0]?.delta?.content;
        if (piece) pieces.push(piece);
      } catch {
        /* ignore */
      }
    });
    for (const piece of pieces) yield piece;
  }

  async chat(messages) {
    let out = "";
    for await (const piece of this.chatStream(messages)) out += piece;
    return out;
  }

  async generate(prompt) {
    const r = await this.fetch(`${this.base}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) throw new Error(`Groq generate error ${r.status}`);
    const obj = await r.json();
    return obj?.choices?.[0]?.message?.content || "";
  }
}

export class OllamaProvider {
  constructor(baseUrl = ollamaUrl(), model = ollamaModel(), fetchImpl = fetch) {
    this.name = "ollama";
    this.baseUrl = String(baseUrl || "").replace(/\/$/, "");
    this.preferred = model;
    this.model = model;
    this.fetch = fetchImpl;
  }

  pickModel(models) {
    if (!models.length) return this.preferred || null;
    if (this.preferred && models.includes(this.preferred)) return this.preferred;
    const prefBase = (this.preferred || "").split(":")[0];
    const hit = models.find((m) => m === this.preferred || m.startsWith(prefBase));
    if (hit) return hit;
    const chat = models.filter((m) => !/embed/i.test(m));
    return (chat[0] || models[0]) ?? null;
  }

  async listModels() {
    const r = await this.fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return [];
    const obj = await r.json();
    return (obj.models || []).map((m) => m.name).filter(Boolean);
  }

  async status() {
    try {
      const models = await this.listModels();
      const model = this.pickModel(models);
      this.model = model;
      if (!model) {
        return {
          online: false,
          reachable: true,
          provider: "ollama",
          model: null,
          models,
          message: "Ollama is reachable but no AI model is installed yet.",
        };
      }
      return {
        online: true,
        reachable: true,
        provider: "ollama",
        model,
        models,
        message: `AI ready: ${model} (via remote Ollama).`,
      };
    } catch (err) {
      return {
        online: false,
        reachable: false,
        provider: "ollama",
        model: this.preferred,
        models: [],
        message: `Remote Ollama could not be reached: ${err.message}`,
      };
    }
  }

  async isOnline() {
    return (await this.status()).online;
  }

  async *chatStream(messages) {
    const st = await this.status();
    if (!st.online) throw new Error(st.message);
    const r = await this.fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: st.model, messages, stream: true, options: { temperature: 0.7 } }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`Ollama error ${r.status}`);
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const obj = JSON.parse(line);
        if (obj.error) throw new Error(obj.error);
        const piece = obj?.message?.content || "";
        if (piece) yield piece;
        if (obj.done) return;
      }
    }
  }

  async chat(messages) {
    let out = "";
    for await (const piece of this.chatStream(messages)) out += piece;
    return out;
  }

  async generate(prompt) {
    const st = await this.status();
    if (!st.online) throw new Error(st.message);
    const r = await this.fetch(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: st.model, prompt, stream: false, options: { temperature: 0.2 } }),
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) throw new Error(`Ollama generate error ${r.status}`);
    const obj = await r.json();
    return obj.response || "";
  }
}

export function createProvider(fetchImpl = fetch) {
  // v2.3: JJ always has the free, no-API-key cloud chain (OVH anonymous models -> Pollinations -> built-in responder).
  // Optional GEMINI/GROQ/OLLAMA settings are tried first when present, then fall back to the free chain.
  const chain = [];
  if (env("GEMINI_API_KEY")) chain.push(new GeminiProvider(env("GEMINI_API_KEY"), geminiModel(), fetchImpl));
  if (env("GROQ_API_KEY")) chain.push(new GroqProvider(env("GROQ_API_KEY"), groqModel(), fetchImpl));
  if (env("OLLAMA_URL")) chain.push(new OllamaProvider(ollamaUrl(), ollamaModel(), fetchImpl));
  if (env("JJ_DISABLE_FREE_AI") !== "1") chain.push(new FreeAIProvider({ fetchImpl }));
  if (!chain.length) return new OfflineProvider();
  if (chain.length === 1) return chain[0];
  return new ChainProvider(chain);
}

export { SETUP_MESSAGE };
