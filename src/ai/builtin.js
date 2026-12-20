/** JJ built-in responder: helpful answers when every free cloud AI is rate-limited or down. No API keys. */

const TZ = process.env.JJ_TIMEZONE || "America/Los_Angeles";
const UA = "JJ-PA/2.2 (personal assistant)";

const SMALL_VAL = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

function wordsToNumbers(text) {
  return String(text).replace(/\b([a-z]+)(?:[\s-]([a-z]+))?\b/gi, (all, a, b) => {
    const x = a.toLowerCase();
    const y = b ? b.toLowerCase() : null;
    if (TENS[x] != null) {
      if (y && SMALL_VAL[y] > 0 && SMALL_VAL[y] < 10) return String(TENS[x] + SMALL_VAL[y]);
      return String(TENS[x]) + (b ? " " + b : "");
    }
    if (SMALL_VAL[x] != null) return String(SMALL_VAL[x]) + (b ? " " + b : "");
    if (x === "hundred") return "00" + (b ? " " + b : "");
    return all;
  });
}

/** Safe arithmetic evaluator (no eval). Returns a number or null. */
export function evalMath(expr) {
  const src = String(expr).replace(/\s+/g, "");
  const tokens = src.match(/\d+(?:\.\d+)?|\*\*|[+\-*/^%()]/g);
  if (!tokens) return null;
  if (tokens.join("").length !== src.length) return null;
  if (!tokens.some((t) => /^\d/.test(t))) return null;
  if (!tokens.some((t) => /^(\*\*|[+\-*/^%])$/.test(t))) return null;
  let i = 0;
  const peek = () => tokens[i];
  const eat = () => tokens[i++];
  function primary() {
    const t = eat();
    if (t === "(") { const v = add(); if (eat() !== ")") throw new Error("paren"); return v; }
    if (t === "-") return -primary();
    if (t === "+") return primary();
    if (t && /^\d/.test(t)) return Number(t);
    throw new Error("tok");
  }
  function power() { const b = primary(); if (peek() === "^" || peek() === "**") { eat(); return b ** power(); } return b; }
  function mul() {
    let v = power();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = eat(); const r = power();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function add() { let v = mul(); while (peek() === "+" || peek() === "-") { const op = eat(); const r = mul(); v = op === "+" ? v + r : v - r; } return v; }
  try {
    const v = add();
    if (i !== tokens.length || !Number.isFinite(v)) return null;
    return v;
  } catch { return null; }
}

function fmt(n) {
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return String(Math.round(n * 1e6) / 1e6);
}

export function tryMath(message) {
  let t = String(message || "").toLowerCase();
  t = t.replace(/^(?:hey |hi |hello )?j\.?\s?j\b[,!.\s]*/i, "").replace(/^(?:what(?:'s| is)|calculate|compute|solve|how much is|tell me)\s+/i, "");
  t = wordsToNumbers(t);
  t = t
    .replace(/\bmultiplied by\b|\btimes\b|×/g, "*")
    .replace(/\bdivided by\b|÷/g, "/")
    .replace(/\bplus\b/g, "+")
    .replace(/\bminus\b/g, "-")
    .replace(/\b(?:to the power of|raised to(?: the power of)?)\b/g, "^")
    .replace(/\bsquared\b/g, "^2")
    .replace(/\bmod(?:ulo)?\b/g, "%")
    .replace(/,/g, "")
    .replace(/[?=.\s]+$/g, "")
    .trim();
  const pct = /^(\d+(?:\.\d+)?)\s*(?:%|percent)\s*of\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (pct) return pct[1] + "% of " + fmt(Number(pct[2])) + " is " + fmt((Number(pct[1]) / 100) * Number(pct[2])) + ".";
  if (/\d\s*x\s*\d/.test(t)) t = t.replace(/(\d)\s*x\s*(?=\d)/g, "$1*");
  if (!/^[\d\s+\-*/^%().]+$/.test(t)) return null;
  const v = evalMath(t);
  if (v == null) return null;
  const pretty = t.replace(/\*/g, " × ").replace(/\//g, " ÷ ").replace(/\s+/g, " ").trim();
  return pretty + " = " + fmt(v) + ".";
}

function conversions(message) {
  const t = String(message || "").toLowerCase();
  const m = /(-?\d+(?:\.\d+)?)\s*(?:°|degrees\s*)?(celsius|fahrenheit|c|f)\b.*?\b(?:to|in|into)\s+(?:degrees\s+)?(celsius|fahrenheit|c|f)\b/.exec(t);
  if (m) {
    const v = Number(m[1]); const from = m[2][0]; const to = m[3][0];
    if (from === to) return fmt(v) + "°" + from.toUpperCase() + " is " + fmt(v) + "°" + to.toUpperCase() + ".";
    const out = from === "c" ? v * 9 / 5 + 32 : (v - 32) * 5 / 9;
    return fmt(v) + "°" + from.toUpperCase() + " is " + fmt(Math.round(out * 10) / 10) + "°" + to.toUpperCase() + ".";
  }
  const units = {
    km: [0.621371, "kilometres", "miles"], miles: [1.609344, "miles", "kilometres"], mi: [1.609344, "miles", "kilometres"],
    kg: [2.2046226, "kilograms", "pounds"], lbs: [0.45359237, "pounds", "kilograms"], pounds: [0.45359237, "pounds", "kilograms"],
    cm: [0.3937008, "centimetres", "inches"], inches: [2.54, "inches", "centimetres"],
  };
  const u = /(-?\d+(?:\.\d+)?)\s*(km|miles|mi|kg|lbs|pounds|cm|inches)\b.*\b(?:to|in|into)\s+[a-z]+/.exec(t);
  if (u && units[u[2]]) {
    const [factor, fromName, toName] = units[u[2]];
    return fmt(Number(u[1])) + " " + fromName + " is about " + fmt(Math.round(Number(u[1]) * factor * 100) / 100) + " " + toName + ".";
  }
  return null;
}

function dateTime(message, now = new Date()) {
  const t = String(message || "").toLowerCase();
  if (/\b(?:what(?:'s| is) the time|current time|time is it|the time now)\b/.test(t)) {
    return "It's " + now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }) + " Pacific time.";
  }
  if (/\b(?:what(?:'s| is)(?: the)? (?:today'?s )?date|what day is (?:it|today)|today'?s date)\b/.test(t)) {
    return "Today is " + now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", year: "numeric", month: "long", day: "numeric" }) + ".";
  }
  return null;
}

function smallTalk(message) {
  const t = String(message || "").toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:hey |hi |hello )?jj /, "").trim();
  if (/^(?:hi|hello|hey|hiya|yo|good morning|good afternoon|good evening|good day|howdy)(?: there)?$/.test(t)) return "Hello! How can I help you today?";
  if (/^(?:how are you(?: doing)?|how are you today|how's it going|what's up|how do you do)$/.test(t)) return "I'm doing well, thanks for asking! What can I help you with?";
  if (/^(?:thanks|thank you|thx|cheers)(?: jj)?$/.test(t)) return "You're welcome!";
  if (/^(?:who are you|what(?:'s| is) your name)$/.test(t)) return "I'm JJ, your personal assistant. I can answer questions, do quick maths, search the web, and remember things for you.";
  if (/\bwhat can you (?:do|help(?: me)?(?: with)?)\b|^(?:help|help me)$/.test(t)) return "I can answer questions, solve maths, look things up on the web, remember notes (say \"remember that…\"), and chat by voice or camera.";
  return null;
}

const JOKES = [
  "Why don't scientists trust atoms? Because they make up everything!",
  "Why did the scarecrow win an award? Because he was outstanding in his field!",
  "What do you call a fake noodle? An impasta!",
  "Why did the bicycle fall over? Because it was two-tired!",
];
const SPACE_FACTS = [
  "A day on Venus is longer than a year on Venus: it takes about 243 Earth days to rotate once but only about 225 to orbit the Sun.",
  "Neutron stars are so dense that a teaspoon of their material would weigh billions of tons on Earth.",
  "The footprints left by Apollo astronauts on the Moon could last for millions of years because there is no wind there.",
];
let jokeIdx = 0;
function funReply(message) {
  const t = String(message || "").toLowerCase();
  if (/\b(?:joke|funny|make me laugh)\b/.test(t)) return JOKES[jokeIdx++ % JOKES.length];
  if (/fun fact/.test(t) && /\b(?:space|moon|planets?|stars?|universe|astronauts?)\b/.test(t)) return SPACE_FACTS[jokeIdx++ % SPACE_FACTS.length];
  if (/^(?:hey |hi |hello )?jj[\s,.!]*$/.test(t.trim())) return "Hi! I'm here. What can I help you with?";
  if (/\b(?:thank you|thanks)\b/.test(t) && t.split(/\s+/).length <= 4) return "You're welcome!";
  if (/\b(?:bye|goodbye|see you)\b/.test(t) && t.split(/\s+/).length <= 5) return "Goodbye! Talk to you soon.";
  return null;
}

function memoryRecall(message, notes) {
  const t = String(message || "").toLowerCase();
  if (!/\b(?:what do you remember|what did i ask you to remember|my notes|what have i told you to remember)\b/.test(t)) return null;
  if (!notes || !notes.length) return "You haven't asked me to remember anything yet. Say \"remember that…\" and I'll keep it.";
  return "Here's what you asked me to remember:\n" + notes.slice(-10).map((n) => "- " + n.text).join("\n");
}

async function fetchJson(fetchImpl, url, timeoutMs) {
  const r = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

const STOP = new Set(["the", "and", "for", "about", "fun", "fact", "facts", "tell", "what", "who", "why", "how", "does", "with", "you", "your"]);

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function subjectOf(message) {
  let t = String(message || "").trim().replace(/[?.!]+$/, "");
  t = t.replace(/^(?:hey |hi |hello )?j\.?\s?j\b[,!.\s]*/i, "");
  const m = /^(?:who(?:'s| is| was| were)|what(?:'s| is| was| are)|where(?:'s| is)|tell me about|explain|define|definition of)\s+(?:the\s+|a\s+|an\s+)?(.+)$/i.exec(t);
  if (!m) return null;
  const s = m[1].trim();
  if (!s || s.split(/\s+/).length > 6) return null;
  if (/^(?:time|date|weather)\b/i.test(s)) return null;
  return s;
}

function firstSentences(text, n = 2) {
  const sentences = String(text).match(/[^.!?]+[.!?]+/g) || [text];
  return sentences.slice(0, n).join("").trim();
}

async function summary(fetchImpl, title) {
  const j = await fetchJson(fetchImpl, "https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title.replace(/ /g, "_")), 4000);
  if (j && j.extract && j.type !== "disambiguation") return j.extract;
  return null;
}

async function lookupFact(message, fetchImpl) {
  const subj = subjectOf(message);
  if (!subj) return null;
  const capital = /^capital of (?:the )?(.+)$/i.exec(subj);
  try {
    if (capital) {
      const place = cap(capital[1].trim());
      const ex = await summary(fetchImpl, place).catch(() => null);
      if (ex) {
        const c = /\bcapital\b[^.]*?\b(?:is|was)\s+([A-Z][\w'’-]+(?: [A-Z][\w'’-]+){0,2})/.exec(ex) || /\b([A-Z][\w'’-]+) is the capital\b/.exec(ex);
        if (c) return "The capital of " + place + " is " + c[1] + ".";
      }
    } else {
      const ex = await summary(fetchImpl, cap(subj)).catch(() => null);
      if (ex) return firstSentences(ex);
    }
  } catch { /* fall through */ }
  try {
    const q = capital ? "capital of " + capital[1] : subj;
    const j = await fetchJson(fetchImpl, "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(q) + "&utf8=1&format=json&srlimit=1", 4000);
    const hit = j?.query?.search?.[0];
    const words = q.toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !STOP.has(w));
    const titleWords = String(hit?.title || "").toLowerCase();
    const relevant = hit && words.length && words.some((w) => titleWords.includes(w));
    if (relevant) {
      const ex = await summary(fetchImpl, hit.title).catch(() => null);
      if (ex) return firstSentences(ex);
    }
  } catch { /* give up */ }
  return null;
}

function fromWebContext(messages) {
  const sys = (messages || []).filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const m = /Live web search results for [^\n]*:\n1\. ([^\n]+)/.exec(sys);
  if (!m) return null;
  const line = m[1];
  const idx = line.indexOf(" — ");
  const snippet = idx >= 0 ? line.slice(idx + 3).trim() : "";
  if (snippet.length < 30) return null;
  return snippet;
}

/** Produce a helpful reply without any cloud AI. */
export async function builtinReply(messages, { notes = [], fetchImpl = fetch } = {}) {
  const last = [...(messages || [])].reverse().find((m) => m.role === "user");
  const message = String(last?.content || "").trim();
  const quick = tryMath(message) || conversions(message) || dateTime(message) || smallTalk(message) || funReply(message) || memoryRecall(message, notes);
  if (quick) return quick;
  const fact = await lookupFact(message, fetchImpl);
  if (fact) return fact;
  const web = fromWebContext(messages);
  if (web) return web;
  if (/\?\s*$/.test(message) || /^(?:who|what|when|where|why|how)\b/i.test(message)) {
    return "My free AI service is busy for a moment, so I couldn't fully answer that yet. Please ask me again in a few seconds.";
  }
  return "Got it. My free AI service is busy for a moment, but your message is saved. Try me again in a few seconds if you'd like a fuller reply.";
}
