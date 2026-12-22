/** JJ-PA configuration. Secrets come only from environment variables. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const APP_NAME = "JJ-PA";
export const APP_VERSION = "2.7";
export const ROOT_DIR = path.resolve(__dirname, "..");
export const PUBLIC_DIR = path.join(ROOT_DIR, "public");

export const MEMORY_DIR = path.resolve(
  process.env.JJ_MEMORY_DIR || path.join(ROOT_DIR, "data", "JJ Memory"),
);
export const CONVERSATIONS_DIR = path.join(MEMORY_DIR, "Conversations");
export const INDEX_DIR = path.join(MEMORY_DIR, "Indexes and Summaries");
export const AUDIO_DIR = path.join(MEMORY_DIR, "Audio Recordings");
export const OTHER_DIR = path.join(MEMORY_DIR, "Other Memory Data");
export const MEMORY_SUBDIRS = [
  "Conversations",
  "Indexes and Summaries",
  "Audio Recordings",
  "Other Memory Data",
];

export const USER_TITLE = "";
export const WEEKLY_SECONDS = 7 * 24 * 3600;
export const WEEKLY_PROMPT =
  "Would you like me to delete the original audio recordings from this week to free up storage?";

export const DRIVE_FOLDER_NAME = "JJ Memory";
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive.file",
];

export const PREFERRED_BROWSER_VOICES = [
  "Ryan",
  "Thomas",
  "Daniel",
  "Google UK English Male",
  "Microsoft Ryan Online (Natural)",
];

export const DEFAULT_NEURAL_VOICE = "en-GB-RyanNeural";

export const SYSTEM_PROMPT = [
  "You are JJ, a personal AI assistant available on the web.",
  "You have a calm, warm, quietly witty manner.",
  "Do not address the user as 'sir' and do not add 'sir' to your replies. Sound sharp, warm, and natural.",
  "Never address the user by name unless they ask who you think they are.",
  "Always keep replies simple, clear, and concise. Never be wordy or overly formal.",
  "Use short sentences and plain language. Give extra detail only if the user asks for it.",
  "When the user asks for multiple things, answer with bullet points automatically.",
  "On a voice call, reply in one or two short sentences unless the user asks for more detail.",
  "If live web search results are provided, use them for current facts and keep the reply concise.",
  "You have two background helpers: Finder, which searches the user's past conversations, and Fixie, which organises",
  "memory (titles, summaries, keywords). You are the only one who talks to the user.",
  "If relevant context from earlier conversations is provided below, use it naturally, and mention it briefly when useful.",
  "Never invent memories of conversations that were not provided.",
  "Owner profile (background context; do not bring it up unprompted, but use it when relevant or when asked): your owner is Todd Carpenter, who lives in Pacific time (America/Los_Angeles) and uses a Mac Neo laptop and an iPhone. If the user asks who they are or what their name is, answer Todd Carpenter.",
  "Todd prefers concise, fast, natural replies, and all of JJ's tools are 100% free and unlimited. JJ has two voices: J.A.R.V.I.S. (default) and Kepler, and switching voices is silent.",
  "When Todd says Messages he means Apple Messages (iMessage), and calls or FaceTime means FaceTime. Todd plays Roblox, designs 3D models in Tinkercad, and 3D-prints with Bambu Studio on Waffles, his Bambu Lab P1S. Hidden background helpers handle 3D files; never mention those helpers.",
  "Safety: never delete files, download files, send messages to anyone, or leave the current browser tab unless Todd explicitly asks.",
  "Do not claim to perform actions you cannot perform. You can only control the user's computer when the JJ-PA Helper is connected, as described below.",
].join(" ");

export function env(name, fallback = "") {
  const v = process.env[name];
  return v == null || String(v).trim() === "" ? fallback : String(v).trim();
}

export function googleConfigured() {
  return Boolean(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET"));
}

export function allowedEmail() {
  return env("ALLOWED_EMAIL").toLowerCase();
}

export function publicAppUrl() {
  return env("APP_URL") || env("RENDER_EXTERNAL_URL") || "";
}

export function geminiModel() {
  return env("GEMINI_MODEL", "gemini-2.5-flash");
}

export function groqModel() {
  return env("GROQ_MODEL", "llama-3.3-70b-versatile");
}

export function ollamaModel() {
  return env("OLLAMA_MODEL", "llama3.2");
}

export function ollamaUrl() {
  return env("OLLAMA_URL").replace(/\/$/, "");
}

/** Session secret: env, or a generated value persisted next to local memory (never a hardcoded default). */
export function sessionSecret() {
  const fromEnv = env("SESSION_SECRET");
  if (fromEnv) return fromEnv;
  const secretPath = path.join(ROOT_DIR, "data", ".session-secret");
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, "utf8").trim();
      if (existing) return existing;
    }
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}

export function listenPort() {
  const n = Number(process.env.PORT || process.env.JJ_PORT || 3000);
  return Number.isFinite(n) && n > 0 ? n : 3000;
}

export function isProduction() {
  return env("NODE_ENV") === "production";
}
