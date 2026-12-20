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

  async function synthesizeEdge(clean, chosen, prosody) {
    const { MsEdgeTTS, OUTPUT_FORMAT } = await getEngine();
    const tts = new MsEdgeTTS();
    try {
      await tts.setMetadata(chosen, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      let opened = prosody ? tts.toStream(escapeXml(clean), prosody) : tts.toStream(escapeXml(clean));
      if (opened && typeof opened.then === "function") opened = await opened;
      const { audioStream } = opened;
      const chunks = [];
      await new Promise((resolve, reject) => {
        let settled = false;
        audioStream.on("data", (c) => chunks.push(Buffer.from(c)));
        audioStream.on("end", () => { if (!settled) { settled = true; resolve(); } });
        audioStream.on("close", () => { if (!settled) { settled = true; resolve(); } });
        audioStream.on("error", (err) => {
          if (settled) return;
          settled = true;
          // keep partial audio only if it is a complete-looking clip
          reject(err);
        });
      });
      return Buffer.concat(chunks);
    } finally {
      try { tts.close(); } catch {}
    }
  }

  async function openStream(text, voice = DEFAULT_NEURAL_VOICE, preset = null) {
    const { clean, chosen, rate, pitch } = prepare(text, voice, preset);
    if (typeof options.synthesizeImpl === "function") {
      const spoken = await options.synthesizeImpl(clean, chosen, { rate, pitch });
      return {
        stream: bufferStream(spoken.audio),
        voice: spoken.voice || chosen,
        mime: spoken.mime || "audio/mpeg",
        close() {},
      };
    }
    // Some neural voices (e.g. Kepler's Andrew) reject SSML pitch shifts and drop the stream.
    // Try the requested prosody, then fall back to the default pitch, then no prosody at all.
    const attempts = [{ rate, pitch }, { rate, pitch: "+0Hz" }, undefined];
    let lastErr = null;
    const start = pitchFallbackVoices.has(chosen) ? 1 : 0;
    for (let ai = start; ai < attempts.length; ai++) {
      const prosody = attempts[ai];
      try {
        const audio = await synthesizeEdge(clean, chosen, prosody);
        if (audio.length) {
          if (ai > 0 && prosody && pitch !== "+0Hz") pitchFallbackVoices.add(chosen);
          return { stream: bufferStream(audio), voice: chosen, mime: "audio/mpeg", close() {} };
        }
        lastErr = new Error("Neural TTS returned no audio");
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("Neural TTS failed");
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
