/* Rank browser fallback voices and list JJ-PA neural voices. */
(function (root) {
  "use strict";

  // v2.2: exactly two voices.
  const VOICE_PRESETS = {
    jarvis: { id: "jarvis", label: "J.A.R.V.I.S.", voice: "en-GB-RyanNeural", rate: "+6%", pitch: "-5Hz", lang: "en-GB" },
    kepler: { id: "kepler", label: "Kepler", voice: "en-US-AndrewMultilingualNeural", rate: "+0%", pitch: "-1Hz", lang: "en-US" },
  };
  const NEURAL_VOICES = [
    { id: "en-GB-RyanNeural", preset: "jarvis", label: "J.A.R.V.I.S.", lang: "en-GB" },
    { id: "en-US-AndrewMultilingualNeural", preset: "kepler", label: "Kepler", lang: "en-US" },
  ];
  const DEFAULT_NEURAL_VOICE = "en-GB-RyanNeural";
  const ROBOTIC_RE = /\b(espeak|festival|robot|compact|novelty|whisper|bad news|good news|bells|boing|bubbles|cellos|deranged|hysterical|pipe organ|trinoids|zarvox|albert|bahh|jester|organ|superstar|junior|kathy|ralph|bruce|agnes|vicki|victoria|grandma|grandpa|rocko|shelley|sandy|eddy|reed|flo|fred)\b/i;

  function voiceName(v) {
    return String((v && v.name) || "");
  }

  function voiceLang(v) {
    return String((v && v.lang) || "");
  }

  function voiceKey(v) {
    if (!v) return "";
    if (v.neural) return "neural:" + (v.id || v.name);
    return String(v.voiceURI || (v.name + "|" + v.lang));
  }

  function isRoboticVoice(v) {
    const n = voiceName(v);
    if (ROBOTIC_RE.test(n)) return true;
    if (/\bdesktop\b/i.test(n) && /microsoft/i.test(n)) return true;
    return false;
  }

  function naturalScore(v) {
    const n = voiceName(v).toLowerCase();
    const lang = voiceLang(v).toLowerCase().replace("_", "-");
    let score = 0;
    if (lang.indexOf("en") === 0) score += 30;
    if (lang.indexOf("en-gb") === 0) score += 20;
    if (lang.indexOf("en-au") === 0) score += 8;
    if (/neural|natural|premium|enhanced|online \(natural\)|studio|wavenet/.test(n)) score += 45;
    if (/google|microsoft/.test(n)) score += 22;
    if (v && v.localService === false) score += 14;
    if (/ryan|thomas|daniel|arthur|oliver|sonia|libby|george|william|natasha|karen|lee|catherine|google uk english|google us english|british|australian/.test(n)) score += 16;
    if (/\bryan\b/.test(n)) score += 12;
    if (/samantha|karen|moira|serena|kate|martha|fiona|tessa|rishi|aria|jenny|guy|davis|jane|nancy/.test(n)) score += 12;
    if (isRoboticVoice(v)) score -= 120;
    return score;
  }

  function compareVoices(a, b) {
    const d = naturalScore(b) - naturalScore(a);
    if (d) return d;
    return voiceName(a).localeCompare(voiceName(b));
  }

  function listSelectableVoices(voices) {
    const all = Array.prototype.slice.call(voices || []);
    const natural = all.filter(function (v) {
      return !isRoboticVoice(v) && naturalScore(v) >= 20;
    }).sort(compareVoices);
    if (natural.length) return natural;
    const english = all.filter(function (v) {
      return /^en/i.test(voiceLang(v)) && !isRoboticVoice(v);
    }).sort(compareVoices);
    if (english.length) return english;
    const rest = all.filter(function (v) { return !isRoboticVoice(v); }).sort(compareVoices);
    if (rest.length) return rest;
    return all.sort(compareVoices);
  }

  function pickDefaultVoice(voices) {
    const list = listSelectableVoices(voices);
    return list[0] || null;
  }

  function findVoice(voices, key) {
    if (!key) return null;
    const all = Array.prototype.slice.call(voices || []);
    for (let i = 0; i < all.length; i++) {
      if (voiceKey(all[i]) === key) return all[i];
    }
    return null;
  }

  function resolveVoice(voices, savedKey) {
    return findVoice(voices, savedKey) || pickDefaultVoice(voices);
  }

  function neuralKey(id) {
    return "neural:" + (id || DEFAULT_NEURAL_VOICE);
  }

  function isNeuralKey(key) {
    return String(key || "").indexOf("neural:") === 0;
  }

  function neuralIdFromKey(key) {
    if (!isNeuralKey(key)) return DEFAULT_NEURAL_VOICE;
    const id = String(key).slice(7);
    for (let i = 0; i < NEURAL_VOICES.length; i++) {
      if (NEURAL_VOICES[i].id === id) return id;
    }
    return DEFAULT_NEURAL_VOICE;
  }

  function normalizePreset(p) {
    return String(p || "").toLowerCase() === "kepler" ? "kepler" : "jarvis";
  }

  const api = {
    VOICE_PRESETS: VOICE_PRESETS,
    normalizePreset: normalizePreset,
    NEURAL_VOICES: NEURAL_VOICES,
    DEFAULT_NEURAL_VOICE: DEFAULT_NEURAL_VOICE,
    isRoboticVoice: isRoboticVoice,
    naturalScore: naturalScore,
    listSelectableVoices: listSelectableVoices,
    pickDefaultVoice: pickDefaultVoice,
    findVoice: findVoice,
    resolveVoice: resolveVoice,
    voiceKey: voiceKey,
    neuralKey: neuralKey,
    isNeuralKey: isNeuralKey,
    neuralIdFromKey: neuralIdFromKey,
  };

  root.JJVoices = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
