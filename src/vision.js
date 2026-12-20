/** JJ-PA v2.2 camera vision using free backends only (Gemini free key, or a remote Ollama vision model). */

import { env, geminiModel, ollamaUrl } from "./config.js";

export const VISION_SYSTEM =
  "You are JJ, a helpful personal assistant looking through the user's camera. " +
  "Describe what you see clearly and concisely in 1 to 3 short natural sentences. " +
  "Do not address the user as 'sir'.";

export const NO_VISION_REPLY =
  "I got the camera snapshot, but camera vision isn't set up on this website yet. " +
  "Add a free GEMINI_API_KEY in the Render Environment Variables and I'll be able to see what you show me.";

export function splitDataUrl(image) {
  const raw = String(image || "").trim();
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is.exec(raw);
  if (m) return { mime: m[1].toLowerCase(), data: m[2].replace(/\s+/g, "") };
  return { mime: "image/jpeg", data: raw.replace(/\s+/g, "") };
}

export function createVision(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;

  function backend() {
    if (env("GEMINI_API_KEY")) return "gemini";
    if (ollamaUrl()) return "ollama";
    return null;
  }

  function status() {
    const b = backend();
    return {
      available: Boolean(b),
      backend: b,
      note: b ? `Camera vision ready via ${b === "gemini" ? "Google Gemini (free tier)" : "remote Ollama"}.` : NO_VISION_REPLY,
    };
  }

  async function geminiVision(prompt, mime, data, voice) {
    const key = env("GEMINI_API_KEY");
    const model = env("GEMINI_VISION_MODEL") || geminiModel();
    const r = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: VISION_SYSTEM }] },
          contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: mime, data } }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: voice ? 160 : 300 },
        }),
        signal: AbortSignal.timeout(45000),
      },
    );
    if (!r.ok) throw new Error(`Gemini vision error ${r.status}`);
    const j = await r.json();
    const text = (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    return { text, model };
  }

  async function ollamaVision(prompt, data, voice) {
    const base = ollamaUrl();
    const tags = await fetchImpl(`${base}/api/tags`, { signal: AbortSignal.timeout(8000) });
    if (!tags.ok) throw new Error(`Ollama error ${tags.status}`);
    const models = ((await tags.json()).models || []).map((m) => m.name || m.model || "");
    const wanted = env("OLLAMA_VISION_MODEL");
    const model = (wanted && models.includes(wanted) && wanted) ||
      models.find((n) => /moondream|llava|vision|bakllava|minicpm-v/i.test(n));
    if (!model) return { text: "", model: null, unavailable: true };
    const r = await fetchImpl(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: "system", content: VISION_SYSTEM },
          { role: "user", content: prompt, images: [data] },
        ],
        options: { num_predict: voice ? 100 : 180, temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(90000),
    });
    if (!r.ok) throw new Error(`Ollama vision error ${r.status}`);
    const j = await r.json();
    return { text: String(j?.message?.content || "").trim(), model };
  }

  async function describe(prompt, image, { voice = false } = {}) {
    const { mime, data } = splitDataUrl(image);
    if (!data) return { ok: false, vision_available: false, model: null, reply: "I didn't receive an image from the camera. Try again?" };
    const b = backend();
    if (!b) return { ok: false, vision_available: false, model: null, reply: NO_VISION_REPLY };
    try {
      const res = b === "gemini" ? await geminiVision(prompt, mime, data, voice) : await ollamaVision(prompt, data, voice);
      if (res.unavailable || !res.text) {
        return {
          ok: false,
          vision_available: false,
          model: res.model || null,
          reply: res.unavailable
            ? "I got the camera snapshot, but the remote Ollama has no vision model installed, so I can't see it yet."
            : "I couldn't make out what's in that camera snapshot. Try again?",
        };
      }
      return { ok: true, vision_available: true, model: res.model, reply: res.text };
    } catch (err) {
      return {
        ok: false,
        vision_available: true,
        model: null,
        reply: "Sorry, I couldn't analyse the camera snapshot right now (" + String(err.message || err) + "). Try again in a moment.",
      };
    }
  }

  return { describe, status, backend };
}
