/** Free Microsoft neural TTS via Edge Read Aloud. No API key. */

import { createRequire } from "node:module";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);

export const DEFAULT_NEURAL_VOICE = "en-GB-RyanNeural";

/** v2.2: exactly two voices, matching the Mac build. */
export const VOICE_PRESETS = {
  jarvis: { id: "jarvis", label: "J.A.R.V.I.S.", voice: "en-GB-RyanNeural", rate: "+6%", pitch: "-5Hz", lang: "en-GB", polish: true },
  kepler: { id: "kepler", label: "Kepler", voice: "en-US-AndrewMultilingualNeural", rate: "+0%", pitch: "-1Hz", lang: "en-US", polish: false },
};
export const DEFAULT_PRESET = "jarvis";
export const JARVIS_FALLBACKS = ["en-GB-RyanNeural", "en-GB-ThomasNeural"];
export const KEPLER_FALLBACKS = ["en-US-GuyNeural", "en-US-AndrewNeural"];

export const NEURAL_VOICES = [
  { id: "en-GB-RyanNeural", preset: "jarvis", label: "J.A.R.V.I.S.", lang: "en-GB", gender: "male" },
  { id: "en-US-AndrewMultilingualNeural", preset: "kepler", label: "Kepler", lang: "en-US", gender: "male" },
];

/** Resolve a preset name ("jarvis"/"kepler") or a neural voice id to a preset. */
export function resolvePreset(preset, voice) {
  const p = String(preset || "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (p === "kepler") return VOICE_PRESETS.kepler;
  if (p === "jarvis") return VOICE_PRESETS.jarvis;
  const v = String(voice || "").replace(/^neural:/, "").trim();
  if (v === "kepler" || v === "en-US-AndrewMultilingualNeural") return VOICE_PRESETS.kepler;
  return VOICE_PRESETS.jarvis;
}

export function cleanSpeechText(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/\s*[—–―]\s*|\s+-{1,}|^-{1,}(?=\s)|\s-{1,}$/g, ", ")
    .replace(/\s+,/g, ",")
    .replace(/[*#_>`~|\\]/g, "")
    .replace(/\[AI unavailable\]\s*/gi, "")
    .replace(/[^\w\s.,!?'’-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ALLOWED = new Set(NEURAL_VOICES.map((v) => v.id));

export function resolveNeuralVoice(voice) {
  const id = String(voice || "").replace(/^neural:/, "").trim();
  if (id === "kepler") return VOICE_PRESETS.kepler.voice;
  if (id === "jarvis") return VOICE_PRESETS.jarvis.voice;
  return ALLOWED.has(id) ? id : DEFAULT_NEURAL_VOICE;
}

function escapeXml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function collectStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    };
    stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    stream.on("end", finish);
    stream.on("close", finish);
    stream.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function bufferStream(audio) {
  return Readable.from([Buffer.from(audio || [])]);
}

export function createTts(options = {}) {
  let engine = options.engine || null;
  const pitchFallbackVoices = new Set(["en-US-AndrewMultilingualNeural"]);

  async function getEngine() {
    if (engine) return engine;
    const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");
    engine = { MsEdgeTTS, OUTPUT_FORMAT };
    return engine;
  }

  function prepare(text, voice = DEFAULT_NEURAL_VOICE, preset = null) {
    const clean = cleanSpeechText(text);
    if (!clean) {
      const err = new Error("Empty text");
      err.code = "EINVAL";
      throw err;
    }
    if (clean.length > 2400) {
      const err = new Error("Text is too long to speak");
      err.code = "EINVAL";
      throw err;
    }
    const chosenPreset = resolvePreset(preset, voice);
    return { clean, chosen: chosenPreset.voice, rate: chosenPreset.rate, pitch: chosenPreset.pitch, preset: chosenPreset.id };
  }

  // Reuse one websocket per voice: opening a fresh Edge connection for every sentence adds latency.
  const clients = new Map();
  const queues = new Map();
  const cache = new Map();
  const CACHE_MAX = 96;

  function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " timed out after " + ms + "ms")), ms); }),
    ]).finally(() => clearTimeout(timer));
  }

  async function clientFor(voice) {
    const { MsEdgeTTS, OUTPUT_FORMAT } = await getEngine();
    let tts = clients.get(voice);
    if (!tts) {
      tts = new MsEdgeTTS();
      clients.set(voice, tts);
    }
    await withTimeout(tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3), 8000, "TTS connect");
    return tts;
  }

  function dropClient(voice) {
    const tts = clients.get(voice);
    clients.delete(voice);
    try { tts?.close(); } catch {}
  }

  function enqueue(voice, fn) {
    const prev = queues.get(voice) || Promise.resolve();
    const run = prev.then(fn, fn);
    queues.set(voice, run.catch(() => {}));
    return run;
  }

  async function synthesizeEdge(clean, chosen, prosody) {
    return enqueue(chosen, async () => {
      const tts = await clientFor(chosen);
      let opened = prosody ? tts.toStream(escapeXml(clean), prosody) : tts.toStream(escapeXml(clean));
      if (opened && typeof opened.then === "function") opened = await opened;
      const { audioStream } = opened;
      const chunks = [];
      await withTimeout(new Promise((resolve, reject) => {
        let settled = false;
        audioStream.on("data", (c) => chunks.push(Buffer.from(c)));
        audioStream.on("end", () => { if (!settled) { settled = true; resolve(); } });
        audioStream.on("close", () => { if (!settled) { settled = true; resolve(); } });
        audioStream.on("error", (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });
      }), 20000, "TTS synthesis").catch((err) => { dropClient(chosen); throw err; });
      return Buffer.concat(chunks);
    });
  }

  function cacheKey(text, preset) { return preset + "|" + text; }

  function remember(key, value) {
    cache.set(key, value);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  async function attempt(clean, voice, prosody) {
    try {
      const audio = await synthesizeEdge(clean, voice, prosody);
      if (audio.length > 200) return audio;
      dropClient(voice);
      return null;
    } catch {
      dropClient(voice);
      return null;
    }
  }

  // Fallbacks exported at module top: J.A.R.V.I.S. stays strictly British (en-GB-*).

  function hedge(promise, ms) {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), ms);
      promise.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
    });
  }

  async function openStream(text, voice = DEFAULT_NEURAL_VOICE, preset = null) {
    const { clean, chosen, rate, pitch, preset: presetId } = prepare(text, voice, preset);
    const key = cacheKey(clean, presetId);
    if (options.enableCache !== false && cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key); cache.set(key, hit); // refresh LRU recency
      return { stream: bufferStream(hit.audio), voice: hit.voice, mime: hit.mime || "audio/mpeg", cached: true, close() {} };
    }
    if (typeof options.synthesizeImpl === "function") {
      const spoken = await options.synthesizeImpl(clean, chosen, { rate, pitch });
      const v = spoken.voice || chosen;
      const mime = spoken.mime || "audio/mpeg";
      if (options.enableCache !== false) remember(key, { audio: spoken.audio, voice: v, mime });
      return { stream: bufferStream(spoken.audio), voice: v, mime, cached: false, close() {} };
    }
    const done = (audio, v) => {
      remember(key, { audio, voice: v });
      return { stream: bufferStream(audio), voice: v, mime: "audio/mpeg", close() {} };
    };
    const isKepler = presetId === "kepler";
    const primaryProsody = isKepler || pitchFallbackVoices.has(chosen) ? { rate, pitch: "+0Hz" } : { rate, pitch };
    const fallbacks = isKepler ? KEPLER_FALLBACKS : JARVIS_FALLBACKS;

    // 1) Preferred voice. Hedge with a fallback if it is slow or drops the connection.
    // Kepler: en-US-AndrewMultilingualNeural is slow/unreliable on Edge right now, so start the fast,
    // reliable en-US-BrianNeural at the same time and use whichever finishes first (Brian unless Andrew wins).
    if (isKepler) {
      const brian = attempt(clean, "en-US-BrianNeural", { rate, pitch: "+0Hz" });
      const andrew = attempt(clean, chosen, primaryProsody);
      const winner = await new Promise((resolve) => {
        let left = 2;
        const fail = () => { if (--left === 0) resolve(null); };
        brian.then((a) => (a ? resolve({ a, v: "en-US-BrianNeural" }) : fail()), fail);
        andrew.then((a) => (a ? resolve({ a, v: chosen }) : fail()), fail);
      });
      if (winner) return done(winner.a, winner.v);
      for (const fb of KEPLER_FALLBACKS) {
        const a = await attempt(clean, fb, { rate, pitch: "+0Hz" });
        if (a) return done(a, fb);
      }
      throw new Error("Neural TTS failed");
    }
    const primary = attempt(clean, chosen, primaryProsody);
    let audio = await hedge(primary, isKepler ? 2800 : 3500);
    if (audio) return done(audio, chosen);

    for (const fb of fallbacks) {
      const fbPitch = fb === chosen ? pitch : (fb === "en-GB-ThomasNeural" ? "-4Hz" : "+0Hz");
      const fp = attempt(clean, fb, { rate, pitch: fbPitch });
      audio = await hedge(fp, 5000);
      if (audio) return done(audio, fb);
      // the preferred voice may still finish while the fallback ran
      audio = await hedge(primary, 10);
      if (audio) return done(audio, chosen);
    }
    // last chance: wait for the preferred voice
    audio = await hedge(primary, 8000);
    if (audio) return done(audio, chosen);
    // one more full retry round
    for (const v of [chosen, ...fallbacks]) {
      audio = await attempt(clean, v, { rate, pitch: "+0Hz" });
      if (audio) return done(audio, v);
    }
    throw new Error("Neural TTS failed");
  }

  async function synthesize(text, voice = DEFAULT_NEURAL_VOICE, preset = null) {
    const opened = await openStream(text, voice, preset);
    try {
      const audio = await collectStream(opened.stream);
      if (!audio.length) throw new Error("Neural TTS returned no audio");
      return { audio, voice: opened.voice, mime: opened.mime || "audio/mpeg" };
    } finally {
      opened.close();
    }
  }

  return {
    defaultVoice: DEFAULT_NEURAL_VOICE,
    voices: NEURAL_VOICES,
    presets: VOICE_PRESETS,
    synthesize,
    openStream,
    resolveNeuralVoice,
  };
}
