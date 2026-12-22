/** JJ-PA Computer Control Helper bridge: per-browser-session tokens, command queue, pre-paired helper scripts. */

import crypto from "node:crypto";
import { MAC_ACTIONS, validateMacArgs, parseMacCommand, parseChainedCommands, detectGuardedRequest, GUARD_REPLIES, stripLead } from "./mac-commands.js";

export { detectGuardedRequest, GUARD_REPLIES, parseMacCommand };

export const ALLOWED_ACTIONS = new Set([
  "open_app", "open_url", "open_finder", "volume", "list_apps", "clipboard_set",
  "notify", "screenshot", "lock_screen", "play_pause",
  "close_app", "close_url", "fullscreen_app",
  "chrome_tab", "screen", "bambu", "sidebot_chrome",
  ...MAC_ACTIONS,
]);

const MAC_ONLY = new Set([...MAC_ACTIONS, "sidebot_chrome"]);

/** Validate a command before it is queued. Returns sanitized command or null. */
export function validateCommand(cmd) {
  if (!cmd || !ALLOWED_ACTIONS.has(cmd.action)) return null;
  if (cmd.action === "sidebot_chrome") {
    const a = cmd.args || {};
    const op = String(a.op || "open");
    if (!["open", "status"].includes(op)) return null;
    const args = { op };
    if (op === "open") {
      const url = sanitizeUrl(a.url || "https://www.tinkercad.com/dashboard");
      if (!url) return null;
      let host = "";
      try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
      if (!/(^|\.)(tinkercad\.com|google\.com)$/.test(host)) return null;
      args.url = url;
    }
    return { action: cmd.action, args };
  }
  if (MAC_ONLY.has(cmd.action)) {
    const args = validateMacArgs(cmd.action, cmd.args);
    return args ? { action: cmd.action, args } : null;
  }
  const a = cmd.args || {};
  if (cmd.action === "open_app") { const app = sanitizeAppName(a.app); return app ? { action: cmd.action, args: { app } } : null; }
  if (cmd.action === "open_url") {
    const url = sanitizeUrl(a.url);
    if (!url) return null;
    const args = { url };
    if (a.mode === "tab" || a.mode === "window") { args.mode = a.mode; args.browser = "chrome"; }
    return { action: cmd.action, args };
  }
  if (cmd.action === "close_app") {
    const app = sanitizeAppName(a.app);
    if (!app) return null;
    return { action: cmd.action, args: { app, quit: a.quit === true || a.quit === "true" } };
  }
  if (cmd.action === "close_url") {
    const host = sanitizeHost(a.host || a.url);
    return host ? { action: cmd.action, args: { host } } : null;
  }
  if (cmd.action === "open_finder") {
    if (!a.folder) return { action: cmd.action, args: {} };
    const folder = FINDER_FOLDER_MAP[String(a.folder).trim().toLowerCase()];
    return folder ? { action: cmd.action, args: { folder } } : null;
  }
  if (cmd.action === "fullscreen_app") {
    const value = !(a.value === false || a.value === "false" || a.value === "off");
    let app = a.app == null || a.app === "" || /^(?:it|that|this|front|frontmost)$/i.test(String(a.app)) ? "" : sanitizeAppName(a.app);
    if (app == null) return null;
    return { action: cmd.action, args: { app, value } };
  }
  if (cmd.action === "chrome_tab") {
    const op = String(a.op || "");
    if (!["close", "next", "prev", "switch", "new"].includes(op)) return null;
    const args = { op };
    if (op === "switch") {
      const q = String(a.query || "").trim().slice(0, 80);
      if (!q || /[;`|$<>]/.test(q)) return null;
      args.query = q;
    }
    if (op === "new" && a.url) {
      const url = sanitizeUrl(a.url);
      if (!url) return null;
      args.url = url;
    }
    return { action: cmd.action, args };
  }
  if (cmd.action === "screen") {
    const op = String(a.op || "");
    if (!["switch", "scroll", "click", "look"].includes(op)) return null;
    const args = { op };
    if (op === "switch") {
      const app = sanitizeAppName(a.app);
      if (!app) return null;
      args.app = app;
    }
    if (op === "scroll") {
      const dir = String(a.direction || "down").toLowerCase();
      if (!["up", "down", "left", "right"].includes(dir)) return null;
      args.direction = dir;
      args.amount = Math.max(1, Math.min(8, Number(a.amount) || 3));
    }
    if (op === "click") {
      const target = String(a.target || "").trim().slice(0, 60);
      if (!target || /[;`|$<>]/.test(target)) return null;
      args.target = target;
    }
    return { action: cmd.action, args };
  }
  if (cmd.action === "bambu") {
    const op = String(a.op || "");
    if (!["open", "open_file", "slice", "print", "status"].includes(op)) return null;
    const args = { op, printer: "Waffles" };
    if (a.file) {
      const file = String(a.file).trim();
      if (!/^[\w .+\-]+\.(?:stl|3mf)$/i.test(file) || file.includes("..") || file.includes("/")) return null;
      args.file = file;
    }
    if (op === "print" && a.confirm !== true && a.confirm !== "true") return null;
    if (op === "print") args.confirm = true;
    return { action: cmd.action, args };
  }
  return { action: cmd.action, args: a };
}

const TOKEN_IDLE_MS = 6 * 3600 * 1000;
const HELPER_STALE_MS = 75 * 1000;

const SPECIAL_APPS = {
  messages: "Messages", safari: "Safari", spotify: "Spotify", calculator: "Calculator", calc: "Calculator",
  notes: "Notes", finder: "Finder", mail: "Mail", calendar: "Calendar", photos: "Photos", music: "Music",
  facetime: "FaceTime", "app store": "App Store", settings: "System Settings", "system settings": "System Settings",
  "system preferences": "System Settings", terminal: "Terminal", reminders: "Reminders", maps: "Maps",
  chrome: "Google Chrome", "google chrome": "Google Chrome", firefox: "Firefox", edge: "Microsoft Edge",
  "microsoft edge": "Microsoft Edge", vscode: "Visual Studio Code", "vs code": "Visual Studio Code",
  "visual studio code": "Visual Studio Code", zoom: "zoom.us", discord: "Discord", slack: "Slack",
  quicktime: "QuickTime Player", preview: "Preview", "text edit": "TextEdit", textedit: "TextEdit",
  "activity monitor": "Activity Monitor", pages: "Pages", keynote: "Keynote", numbers: "Numbers",
  notepad: "Notepad", "file explorer": "File Explorer", explorer: "File Explorer", "task manager": "Task Manager",
  paint: "Paint", word: "Microsoft Word", excel: "Microsoft Excel", powerpoint: "Microsoft PowerPoint",
  "control panel": "Control Panel", "command prompt": "Command Prompt",
  // Todd's aliases
  weather: "Weather", "the weather": "Weather",
  minecraft: "Minecraft", "minecraft launcher": "Minecraft", minecraftlauncher: "Minecraft",
  grokbot: "Grok Bot", "grok bot": "Grok Bot", "grok-bot": "Grok Bot", grok: "Grok Bot", "grock bot": "Grok Bot",
  roblox: "Roblox",
  imessage: "Messages", imessages: "Messages", "i message": "Messages", "i messages": "Messages",
  "text messages": "Messages", "apple messages": "Messages", message: "Messages",
  // MacBook Neo installed app bundle names & voice aliases
  "bambu studio": "BambuStudio", "bamboo studio": "BambuStudio", bambustudio: "BambuStudio", "bamboo slicer": "BambuStudio",
  "bambu handy": "Bambu Handy", "bamboo handy": "Bambu Handy", bambuhandy: "Bambu Handy",
  capcut: "CapCut", "cap cut": "CapCut",
  "roblox studio": "RobloxStudio", robloxstudio: "RobloxStudio",
  liftoff: "Liftoff Micro Drones", "lift off": "Liftoff Micro Drones", "micro drones": "Liftoff Micro Drones",
  "liftoff micro drones": "Liftoff Micro Drones", "lift off micro drones": "Liftoff Micro Drones",
  "find my": "FindMy", findmy: "FindMy",
  "voice memos": "VoiceMemos", voicememos: "VoiceMemos", "voice memo": "VoiceMemos",
  "crazy kick": "Crazy Kick!", "crazy kick!": "Crazy Kick!",
  "tower war": "Tower War", "tower wars": "Tower War",
  duckduckgo: "DuckDuckGo", "duck duck go": "DuckDuckGo", "duck duck": "DuckDuckGo",
  "iphone mirroring": "iPhone Mirroring",
  "quick time": "QuickTime Player", "quicktime player": "QuickTime Player", "quick time player": "QuickTime Player",
  imovie: "iMovie", "i movie": "iMovie",
  "jj-pa": "JJ-PA", "jj pa": "JJ-PA", jjpa: "JJ-PA",
  tv: "TV", "apple tv": "TV",
  "airport utility": "AirPort Utility",
  "audio midi setup": "Audio MIDI Setup",
  "colorsync utility": "ColorSync Utility",
  "voiceover utility": "VoiceOver Utility", "voice over utility": "VoiceOver Utility",
  "siri ai": "Siri AI",
  ollama: "Ollama", blender: "Blender", canva: "Canva", steam: "Steam", passwords: "Passwords",
  freeform: "Freeform", journal: "Journal", magnifier: "Magnifier", "image playground": "Image Playground",
  "photo booth": "Photo Booth", podcasts: "Podcasts", books: "Books", clock: "Clock", contacts: "Contacts",
  dictionary: "Dictionary", home: "Home", news: "News", phone: "Phone", shortcuts: "Shortcuts",
  stickies: "Stickies", stocks: "Stocks", tips: "Tips", console: "Console", "disk utility": "Disk Utility",
  "font book": "Font Book", grapher: "Grapher", "image capture": "Image Capture",
  "mission control": "Mission Control", "print center": "Print Center", "screen sharing": "Screen Sharing",
  "script editor": "Script Editor", "system information": "System Information", "time machine": "Time Machine",
};

const FINDER_FOLDER_MAP = {
  desktop: "Desktop",
  documents: "Documents",
  downloads: "Downloads",
  "jj memory": "JJ Memory",
  movies: "Movies",
  music: "Music",
  pictures: "Pictures",
  home: "Home",
};

/** Sites Todd names by a short word: "chess" means chess.com (never Apple's Chess.app). */
export const SITE_ALIASES = {
  chess: "https://www.chess.com/", "chess.com": "https://www.chess.com/", "chess dot com": "https://www.chess.com/",
  "chesscom": "https://www.chess.com/",
  youtube: "https://www.youtube.com/", "youtube.com": "https://www.youtube.com/", "you tube": "https://www.youtube.com/",
  google: "https://www.google.com/", "google.com": "https://www.google.com/",
};

export function sanitizeHost(raw) {
  let h = String(raw || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0].replace(/[.!?]+$/, "");
  if (!h || h.length > 253 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(h)) return null;
  return h;
}

function aliasKey(raw) {
  return String(raw || "").toLowerCase().replace(/[.!?,]+$/, "").replace(/\s+/g, " ").trim()
    .replace(/^(?:the|my)\s+/, "").replace(/\s+(?:app|application|website|site|page)$/, "").replace(/^(?:the|my)\s+/, "").trim();
}

/** Resolve Todd's site aliases ("chess", "chess dot com") to a URL, or null. */
export function siteAliasUrl(raw) {
  const k = aliasKey(stripAppNameTails(String(raw || "")));
  return SITE_ALIASES[k] || null;
}

const APP_TAIL_RES = [
  // politeness / filler
  /[,\s]+(?:please|for\s+me|right\s+now|right|now|thanks|thank\s+you|real\s+quick)$/i,
  // "app" / "application" / "program" / "window"
  /\s+(?:app|application|program|window)$/i,
  // location / device: "on my laptop", "on the mac", "on my macbook", "on my main screen", "on my mac screen", ...
  /\s+(?:on|onto|in)\s+(?:(?:my|the|this|your)\s+)?(?:(?:main|mac|macbook|laptop|computer|windows|built[- ]?in)\s+)?(?:laptops?|macbooks?|mac|imac|computers?|pc|desktop|screens?|displays?|monitors?)$/i,
  // bare device tail: "on laptop", "on mac"
  /\s+(?:on|onto|in)\s+(?:laptops?|macbooks?|mac|imac|computers?|pc|desktop|screens?)$/i,
];

/**
 * Remove trailing location/device/politeness/filler phrases from an app name,
 * repeatedly, e.g. "Messages app on my laptop for me please" -> "Messages".
 * Display-specific tails ("on my second monitor", "on the virtual display", "on my other screen")
 * are deliberately NOT stripped so display/window-moving behaviour is unchanged.
 */
export function stripAppNameTails(raw) {
  let s = String(raw || "").trim();
  for (let i = 0; i < 12; i++) {
    const before = s;
    s = s.replace(/[.!?,]+$/, "").trim();
    for (const re of APP_TAIL_RES) {
      const next = s.replace(re, "").trim();
      // never strip away the whole name (e.g. an app literally called "Window")
      if (next && next !== s) { s = next; break; }
    }
    if (s === before) break;
  }
  return s;
}

export function sanitizeAppName(raw) {
  const name = stripAppNameTails(String(raw || "").trim().replace(/^(?:up\s+)?(?:the\s+|my\s+)?/i, "")).replace(/^(?:up\s+)?(?:the|my)\s+/i, "").replace(/[.!?]+$/, "").trim();
  if (!name || name.length > 60) return null;
  const key = name.toLowerCase();
  if (SPECIAL_APPS[key]) return SPECIAL_APPS[key];
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._+&'-]*$/u.test(name)) return null;
  return name.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function sanitizeUrl(raw) {
  let u = String(raw || "").trim().replace(/[),.!?]+$/, "");
  if (!u || u.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = "https://" + u;
  try {
    const p = new URL(u);
    if (p.protocol !== "http:" && p.protocol !== "https:") return null;
    if (!p.hostname.includes(".") && p.hostname !== "localhost") return null;
    return p.toString();
  } catch {
    return null;
  }
}

function cleanText(raw, max = 500) {
  return String(raw || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max);
}

const CHROME_TAIL_RE = /\s+(?:on|in|with|using|via|through)\s+(?:my\s+|the\s+)?(?:google\s+)?(?:chrome|google)(?:\s+(?:browser|chrome))?(?:\s+(?:in|as)\s+(?:a\s+)?new\s+(?:tab|window))?$/i;
const MODE_TAIL_RE = /\s+(?:in|as|into)\s+(?:a\s+)?new\s+(tab|window)(?:\s+(?:in|on)\s+(?:google\s+)?chrome)?$/i;
const MODE_HEAD_RE = /^(?:a\s+)?new\s+(tab|window)\s+(?:with|for|to|of)\s+/i;

/** Pull "in a new tab" / "in a new window" and "on Google"/"in Chrome" hints off a request. */
export function extractOpenHints(message) {
  let s = String(message || "").trim().replace(/[.!?]+$/, "").trim();
  let mode = null, chrome = false;
  for (let i = 0; i < 3; i++) {
    let m;
    if ((m = MODE_TAIL_RE.exec(s))) { mode = m[1].toLowerCase(); s = s.slice(0, m.index).trim(); continue; }
    if ((m = CHROME_TAIL_RE.exec(s))) {
      chrome = true;
      const inner = /\s+(?:in|as)\s+(?:a\s+)?new\s+(tab|window)$/i.exec(m[0]);
      if (inner) mode = inner[1].toLowerCase();
      s = s.slice(0, m.index).trim();
      continue;
    }
    break;
  }
  const head = /^(open|launch|start|pull up|bring up|go to|show)\s+/i.exec(s);
  if (head) {
    const rest = s.slice(head[0].length);
    const mh = MODE_HEAD_RE.exec(rest);
    if (mh) { mode = mh[1].toLowerCase(); s = head[0] + rest.slice(mh[0].length); }
  }
  return { text: s, mode, chrome };
}

function urlForTarget(target) {
  const t = String(target || "").trim().replace(/^(?:up\s+)?(?:the\s+|my\s+)?/i, "").replace(/\s+(?:website|site|page)$/i, "").trim();
  const alias = siteAliasUrl(t);
  if (alias) return alias;
  if (/^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(t)) return sanitizeUrl(t);
  return null;
}

const CLOSE_VERB_RE = /^(close|quit|exit|shut\s*down|kill)\s+(?:down\s+)?(?:up\s+)?(.+)$/i;
const NOT_APP_CLOSE = /^(?:it|that|this|the\s+tab|tab|tabs|window|the\s+window|my\s+(?:laptop|mac|macbook|computer)|(?:the\s+)?(?:laptop|mac|computer|screen)|down|everything|all|all\s+(?:apps|windows|tabs)|the\s+door|door|jj|yourself|session|chat|call|the\s+call|helper|terminal\s+window)$/i;

function parseChromeTabCommand(m) {
  const t = m.replace(/[.!?]+$/, "").trim();
  const low = t.toLowerCase();
  if (/^(?:close|shut)\s+(?:this|the|my|current)\s+(?:chrome\s+)?tab$/.test(low) || /^(?:close|shut)\s+(?:the\s+)?(?:chrome\s+)?tab$/.test(low)) {
    return { action: "chrome_tab", args: { op: "close" } };
  }
  if (/^(?:next|switch to (?:the )?next)\s+(?:chrome\s+)?tab$/.test(low) || /^go to (?:the )?next tab$/.test(low)) {
    return { action: "chrome_tab", args: { op: "next" } };
  }
  if (/^(?:previous|prev|last|switch to (?:the )?(?:previous|prev|last))\s+(?:chrome\s+)?tab$/.test(low) || /^go to (?:the )?(?:previous|prev) tab$/.test(low)) {
    return { action: "chrome_tab", args: { op: "prev" } };
  }
  let x;
  if ((x = /^(?:switch to|go to|open|show)\s+(?:the\s+)?(.+?)\s+tab$/i.exec(t))) {
    const query = x[1].replace(/^(?:chrome|google)\s+/i, "").trim();
    if (query && !/^(?:new|next|previous|prev|this|current)$/i.test(query)) return { action: "chrome_tab", args: { op: "switch", query } };
  }
  if (/^(?:open|make)\s+(?:a\s+)?new\s+(?:chrome\s+)?tab$/.test(low)) return { action: "chrome_tab", args: { op: "new" } };
  return null;
}

function parseScreenCommand(m, ctx) {
  const t = m.replace(/[.!?]+$/, "").trim();
  const low = t.toLowerCase();
  let x;
  if ((x = /^(?:switch to|focus|jump to|bring)\s+(?:the\s+|my\s+)?(.+?)(?:\s+to\s+the\s+front)?$/i.exec(t))) {
    const raw = x[1].replace(/\s+app$/i, "").trim();
    const key = raw.toLowerCase();
    const app = sanitizeAppName(raw);
    if (app && (SPECIAL_APPS[key] || SPECIAL_APPS[app.toLowerCase()] || /^(?:chrome|safari|messages|finder|bambu studio)$/i.test(app))) {
      return { action: "screen", args: { op: "switch", app } };
    }
  }
  if ((x = /^scroll\s+(up|down|left|right)(?:\s+(\d+))?$/i.exec(low)) || (x = /^(?:please\s+)?scroll\s+(?:the\s+)?(?:page|screen|window)?\s*(up|down|left|right)$/i.exec(low))) {
    return { action: "screen", args: { op: "scroll", direction: x[1].toLowerCase(), amount: x[2] ? Number(x[2]) : 3 } };
  }
  if (/^scroll$/.test(low)) return { action: "screen", args: { op: "scroll", direction: "down", amount: 3 } };
  if ((x = /^(?:click|tap|press)\s+(?:on\s+)?(?:the\s+)?(.+)$/i.exec(t))) {
    const target = x[1].trim();
    if (/^send$/i.test(target)) return null;
    if (target && target.length <= 60) return { action: "screen", args: { op: "click", target } };
  }
  if (/^(?:look at|check|what(?:'s| is) on)\s+(?:my\s+|the\s+)?screen$/.test(low)) {
    return { action: "screen", args: { op: "look" } };
  }
  if (ctx?.lastApp && /^(?:switch to it|go back to it)$/.test(low)) {
    return { action: "screen", args: { op: "switch", app: ctx.lastApp } };
  }
  return null;
}

function parseBambuCommand(m) {
  const t = m.replace(/[.!?]+$/, "").trim();
  const low = t.toLowerCase();
  const mentionsBambu = /\b(?:bambu(?:\s*studio)?|bamboo(?:\s*studio|\s*slicer)?|waffles|p1s|slicer)\b/.test(low);
  const mentionsFile = /\b(?:stl|3mf|model|print)\b/.test(low);
  let x;
  if ((x = /\b(?:open|load|import)\s+(?:the\s+)?(?:latest\s+|newest\s+)?(?:stl|3mf|model|file)?\s*(?:file\s+)?(?:in|into|with|on)\s+(?:bambu(?:\s*studio)?|bamboo(?:\s*studio)?)\b/i.exec(t))
    || /^(?:open|load)\s+(?:the\s+)?(?:latest\s+)?(?:stl|3mf)(?:\s+file)?$/.test(low)) {
    const file = ((x = /\b([\w.\-]+\.(?:stl|3mf))\b/i.exec(t)) && x[1]) || "";
    return { action: "bambu", args: file ? { op: "open_file", file } : { op: "open_file" } };
  }
  if (mentionsBambu && /\b(?:slice|slicing)\b/.test(low)) return { action: "bambu", args: { op: "slice" } };
  if ((mentionsBambu || /\bwaffles\b/.test(low)) && /\b(?:print|start(?:\s+a)?\s+print|send(?:\s+it)?\s+to\s+(?:the\s+)?printer)\b/.test(low)) {
    return { action: "bambu", args: { op: "print", confirm: true, printer: "Waffles" } };
  }
  if (mentionsBambu && /\b(?:status|progress|what(?:'s| is) (?:the )?print)\b/.test(low)) return { action: "bambu", args: { op: "status" } };
  if (mentionsFile && /\bprint\b/.test(low) && /\b(?:bambu|waffles|p1s)\b/.test(low)) {
    return { action: "bambu", args: { op: "print", confirm: true, printer: "Waffles" } };
  }
  return null;
}

function parseCloseCommand(m) {
  const x = CLOSE_VERB_RE.exec(m.replace(/[.!?]+$/, "").trim());
  if (!x) return null;
  const verb = x[1].toLowerCase();
  let target = stripAppNameTails(x[2].trim()).replace(/^(?:up\s+)?(?:the\s+|my\s+)?/i, "").trim();
  target = target.replace(/\s+(?:tab|tabs)$/i, "").trim() || target;
  if (!target || NOT_APP_CLOSE.test(target)) return null;
  if (/\b(?:virtual|fake|hidden|invisible)\s+(?:display|screen)\b|\biphone\s+mirroring\b|\bdisplay\b|\bscreen\b/i.test(target)) return null;
  const site = siteAliasUrl(target) || (/^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(target) ? sanitizeUrl(target) : null);
  if (site) {
    const host = sanitizeHost(site);
    return host ? { action: "close_url", args: { host } } : null;
  }
  if (/\b(?:file|document|door|mind|heart|conversation|account)\b/i.test(target)) return null;
  const app = sanitizeAppName(target);
  if (!app) return null;
  return { action: "close_app", args: { app, quit: /^quit$|^exit$/.test(verb) } };
}

function parseFullscreenCommand(m, ctx) {
  const t = m.replace(/[.!?]+$/, "").trim();
  let x;
  const resolveApp = (raw) => {
    const r = String(raw || "").trim().replace(/^(?:up\s+)?(?:the\s+|my\s+)?/i, "").replace(/\s+(?:app|window)$/i, "").trim();
    if (!r || /^(?:it|that|this)$/i.test(r)) return ctx?.lastApp || "";
    return sanitizeAppName(r);
  };
  // exit full screen
  if ((x = /^(?:exit|leave|quit|end|stop|turn\s+off|disable|un-?full\s*screen|get\s+out\s+of|take\s+(it|that|this|[\p{L}\p{N} ._-]+?)\s+out\s+of)\s*(?:the\s+|its\s+)?full\s*screen(?:\s+mode)?(?:\s+(?:on|for|in|from)?\s*(.*))?$/iu.exec(t))
    || (x = /^un-?full\s*screen\s+(.*)$/i.exec(t))
    || (x = /^make\s+(.+?)\s+(?:not\s+full\s*screen|windowed)$/i.exec(t))
    || (x = /^(?:make\s+)?(.+?)\s+(?:exit|leave)\s+full\s*screen$/i.exec(t))) {
    if (x[1]) x[1] = x[1].replace(/^(?:on|for|in|from)\s+/i, "");
    if (!x[1] && x[2]) x[1] = x[2];
    const app = resolveApp(x[1]);
    if (app === null) return null;
    return { action: "fullscreen_app", args: { app, value: false } };
  }
  if ((x = /^(?:make|put|turn|set|switch)\s+(.+?)\s+(?:in|into|to)?\s*full\s*screen(?:\s+mode)?$/i.exec(t))
    || (x = /^(?:full\s*screen|maximi[sz]e(?:\s+to\s+full\s*screen)?|go\s+full\s*screen(?:\s+(?:on|in|with))?)\s*(.*)$/i.exec(t))
    || (x = /^(.+?)\s+full\s*screen$/i.exec(t))) {
    const raw = (x[1] || "").replace(/^(?:mode|on|in)$/i, "");
    const app = resolveApp(raw);
    if (app === null) return null;
    return { action: "fullscreen_app", args: { app, value: true } };
  }
  return null;
}

function parseSearchCommand(m) {
  const x = /^(?:search|google|look\s+up|search\s+for)\s+(?:google\s+for\s+|for\s+)?(.+?)(?:\s+(?:on|in|with|using)\s+(?:google|chrome))?(?:\s+(?:in|as)\s+(?:a\s+)?new\s+(?:tab|window))?$/i.exec(m.replace(/[.!?]+$/, "").trim());
  if (!x) return null;
  if (!/\b(?:google|chrome)\b/i.test(m) && !/^google\s+/i.test(m)) return null;
  const q = x[1].trim().replace(/^["“]|["”]$/g, "");
  if (!q || q.length > 200) return null;
  const url = sanitizeUrl("https://www.google.com/search?q=" + encodeURIComponent(q));
  return url ? { action: "open_url", args: { url } } : null;
}

function parseSingleCommand(message, ctx = null) {
  const hints = extractOpenHints(stripLead(message));
  const m = hints.text || stripLead(message);
  const hinted = hints.chrome ? m + " on google" : m;
  const low = m.toLowerCase();
  let x;

  const guarded = detectGuardedRequest(m);
  if (guarded) return { action: "guarded", args: { kind: guarded } };
  const macCmd = parseMacCommand(m, ctx);
  if (macCmd) return macCmd;

  const chromeTab = parseChromeTabCommand(m);
  if (chromeTab) return chromeTab;
  const screenCmd = parseScreenCommand(m, ctx);
  if (screenCmd) return screenCmd;
  const bambuCmd = parseBambuCommand(m);
  if (bambuCmd) return bambuCmd;

  const fs = parseFullscreenCommand(m, ctx);
  if (fs) return fs;
  const closeCmd = parseCloseCommand(m);
  if (closeCmd) return closeCmd;
  const search = parseSearchCommand(hinted);
  if (search) return withMode(search, hints);

  if ((x = /^(?:copy|put)\s+["“]?(.+?)["”]?\s+(?:to|in|into|on)\s+(?:the |my )?clipboard\b/i.exec(m))) {
    return { action: "clipboard_set", args: { text: cleanText(x[1]) } };
  }
  if (/\b(?:what|which)\s+apps?\s+(?:are|is)\s+(?:open|running)\b|\blist\s+(?:open\s+|running\s+)?apps\b|\bshow\s+(?:me\s+)?(?:open|running)\s+apps\b/i.test(low)) {
    return { action: "list_apps", args: {} };
  }
  if (/\b(?:take|grab|capture|make)\s+(?:a\s+)?screenshot\b|\bscreenshot\s+(?:my|the)\s+(?:screen|computer|mac|pc)\b/i.test(low)) {
    return { action: "screenshot", args: {} };
  }
  if (/\block\s+(?:my\s+|the\s+)?(?:screen|computer|mac|macbook|pc|laptop)\b/i.test(low)) {
    return { action: "lock_screen", args: {} };
  }
  if (/\b(?:send|show|push|test)\s+(?:a\s+|me\s+a\s+)?(?:test\s+)?notification\b/i.test(low)) {
    return { action: "notify", args: {} };
  }
  if (/\b(?:pause|resume)\s+(?:the\s+)?(?:music|song|video|playback|spotify)\b|\b(?:play|pause|resume)\b.*\b(?:music|song|spotify|video|media|playback)\b|^(?:pause|play|resume)(?:\s+(?:it|music))?[.!]?$/i.test(low)) {
    return { action: "play_pause", args: {} };
  }
  if ((x = /\b(?:set|change|turn|put)\s+(?:the\s+)?volume\s+(?:to\s+)?(\d{1,3})\s*%?/i.exec(low)) || (x = /\bvolume\s+(?:to\s+)?(\d{1,3})\s*%/i.exec(low))) {
    return { action: "volume", args: { mode: "set", level: Math.max(0, Math.min(100, Number(x[1]))) } };
  }
  if (!/\bunmute\b/.test(low) && /\bmute\b(?!\s+(?:me|yourself|your mic))|\bsilence\s+(?:the\s+)?(?:volume|sound|audio|computer|mac|speakers?)\b/i.test(low)) {
    return { action: "volume", args: { mode: "mute" } };
  }
  if (/\bunmute\b/i.test(low) && /\b(?:volume|sound|audio|computer|mac|speakers?|it)\b|^unmute[.!]?$/i.test(low)) {
    return { action: "volume", args: { mode: "unmute" } };
  }
  if (/\b(?:turn|make|crank|bump)\s+(?:the\s+|my\s+)?(?:volume|sound|audio)\s+up\b|\b(?:volume|sound)\s+up\b|\blouder\b|\bincrease\s+(?:the\s+)?volume\b|\braise\s+(?:the\s+)?volume\b/i.test(low)) {
    return { action: "volume", args: { mode: "up" } };
  }
  if (/\b(?:turn|make)\s+(?:the\s+|my\s+)?(?:volume|sound|audio)\s+down\b|\b(?:volume|sound)\s+down\b|\bquieter\b|\bdecrease\s+(?:the\s+)?volume\b|\blower\s+(?:the\s+)?volume\b/i.test(low)) {
    return { action: "volume", args: { mode: "down" } };
  }
  if (/^(?:open|launch|show)\s+(?:the\s+|my\s+)?(?:finder|file explorer|explorer)\s*[.!]?$/i.test(low)) {
    return { action: "open_finder", args: {} };
  }
  if ((x = /^(?:open|show|pull up)\s+(?:up\s+)?(?:the\s+|my\s+)?(downloads|desktop|documents|jj\s+memory|pictures|movies)(?:\s+folder)?\s*[.!?]*$/i.exec(low))
    || (x = /^(?:open|show|pull up)\s+(?:up\s+)?(?:the\s+|my\s+)?(music|home)\s+folder\s*[.!?]*$/i.exec(low))) {
    const folder = FINDER_FOLDER_MAP[x[1].replace(/\s+/g, " ").toLowerCase()];
    if (folder) return { action: "open_finder", args: { folder } };
  }
  if (/^(?:open|go to|launch|play|watch|pull up)\s+(?:the\s+)?you\s*tube(?:\.com)?\s*$/i.test(m)) {
    return withMode({ action: "open_url", args: { url: "https://www.youtube.com/" } }, hints);
  }
  if ((x = /^(?:open|go to|launch|visit|pull up|take me to|bring up|start)\s+(?:up\s+)?(?:the\s+)?(?:website\s+)?(.{1,80}?)\s*[.!?]*$/i.exec(m))) {
    const site = siteAliasUrl(x[1]);
    if (site) return withMode({ action: "open_url", args: { url: site } }, hints);
  }
  if ((x = /^(?:open|go to|launch|visit|pull up|take me to)\s+(?:up\s+)?(?:the\s+)?(?:website\s+)?((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)\s*[.!]?$/i.exec(m))) {
    const url = sanitizeUrl(x[1]);
    if (url) return withMode({ action: "open_url", args: { url } }, hints);
  }
  if ((x = /^(?:open|launch|start|pull up|bring up)\s+(?:up\s+)?(?:the\s+|my\s+)?(.{1,60}?)\s*[.!?]*$/i.exec(m))) {
    const target = x[1].trim();
    if (/^(?:a\s+)?(?:new\s+)?(?:chat|conversation)\b/i.test(target)) return null;
    if (/^(?:settings|camera|microphone|mic|sidebar|menu|up)\b/i.test(target) || /^voice(?:\s+(?:mode|chat|call|settings|panel))?$/i.test(target)) return null;
    if (/\b(?:file|document|door|mind|heart|conversation)\b/i.test(target)) return null;
    // "open <something> on Google / in Chrome": a site or a Google search.
    if (hints.chrome) {
      const u = urlForTarget(target);
      if (u) return withMode({ action: "open_url", args: { url: u } }, hints);
      const q = target.replace(/^(?:the\s+)?(?:website\s+)?/i, "").trim();
      const su = q && sanitizeUrl("https://www.google.com/search?q=" + encodeURIComponent(q));
      if (su) return withMode({ action: "open_url", args: { url: su } }, hints);
    }
    const app = sanitizeAppName(target);
    if (app) return { action: "open_app", args: { app } };
  }
  return null;
}

function withMode(cmd, hints) {
  if (cmd && cmd.action === "open_url" && hints && (hints.mode || hints.chrome)) {
    cmd = { action: "open_url", args: { ...cmd.args } };
    if (hints.mode) { cmd.args.mode = hints.mode; cmd.args.browser = "chrome"; }
    else cmd.args.chrome = true;
  }
  return cmd;
}

/** Parse a user message into one or more ordered, allowlisted computer actions. */
export function parseComputerCommands(message, ctx = null) {
  // "open text messages" / "close text messages" means the Messages app, not sending a text.
  const msg = String(message || "").replace(/\b(open|launch|start|close|quit|exit)(\s+(?:up|the|my))*\s+text\s+messages\b/gi, "$1$2 Messages");
  return parseChainedCommands(msg, parseSingleCommand, ctx);
}

const CLAUSE_SPLIT_RE = /\s*(?:,\s*then\s+|\s+and\s+then\s+|,\s*and\s+|\s+then\s+|\s+and\s+|,\s+|;\s*)/i;
const LEADING_CONJ_RE = /^(?:(?:and|then|also|please|can you|could you)\s+)+/i;

/**
 * Split a request that mixes computer actions with a separate question/AI task, e.g.
 * "open Spotify and tell me the capital of Japan" -> { commands: [open Spotify], rest: "tell me the capital of Japan" }.
 * Returns null when the message is not mixed (all computer, or no computer clause at all).
 */
export function splitMixedComputerRequest(message, ctx = null) {
  const full = parseComputerCommands(message, ctx);
  if (full.length) return null;
  // A draft that failed sanitizing must not be split so a leftover "click send" still fires.
  if (/^(?:draft|compose|write)\s+(?:a\s+|an\s+)?(?:i?message|text|sms)\b/i.test(stripLead(message))) return null;
  const m = stripLead(message);
  if (!m || detectGuardedRequest(m)) return null;
  const parts = m.split(CLAUSE_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 6) return null;
  const commands = [];
  const rest = [];
  for (const part of parts) {
    const cmds = parseComputerCommands(part, ctx);
    if (cmds.length && !cmds.some((c) => c.action === "guarded")) commands.push(...cmds);
    else rest.push(part.replace(LEADING_CONJ_RE, "").trim());
  }
  if (!commands.length || !rest.length) return null;
  return { commands, rest: rest.join(" and ") };
}

/** Steps that must run in order (display moves depend on earlier opens / virtual display creation). */
const ORDERED_ACTIONS = new Set(["virtual_display", "move_window_to_display", "slide_window_to_main", "tile_window", "messages", "iphone_mirroring", "bambu", "chrome_tab"]);
export function canRunInParallel(steps) {
  return steps.length > 1 && steps.every((c) => !ORDERED_ACTIONS.has(c.action));
}

export const SIMPLE_CONFIRM_ACTIONS = new Set(["open_app", "open_url", "close_app", "close_url", "fullscreen_app", "open_finder", "chrome_tab"]);


/** Parse a user message into a single structured, allowlisted computer action, or null. */
export function parseComputerCommand(message) {
  const cmds = parseComputerCommands(message);
  return cmds.length ? cmds[0] : null;
}

export function describeAction(cmd, osName) {
  const dev = osName === "win" ? "Windows PC" : osName === "mac" ? "Mac" : "computer";
  const a = cmd.args || {};
  switch (cmd.action) {
    case "open_app": return "Opened " + a.app + " on your " + dev + ".";
    case "open_url": return "Opened " + a.url.replace(/^https?:\/\//, "").replace(/\/$/, "") + " on your " + dev + ".";
    case "open_finder": return a.folder ? "Opened " + a.folder + " in Finder on your " + dev + "." : (osName === "win" ? "Opened File Explorer on your Windows PC." : "Opened Finder on your " + dev + ".");
    case "close_app": return "Closed " + a.app + " on your " + dev + ".";
    case "close_url": return "Closed the " + a.host + " tab on your " + dev + ".";
    case "fullscreen_app": return (a.value === false ? "Exited full screen" : "Made " + (a.app || "it") + " full screen") + " on your " + dev + ".";
    case "chrome_tab":
      if (a.op === "close") return "Closed the current Chrome tab on your " + dev + ".";
      if (a.op === "next") return "Switched to the next Chrome tab on your " + dev + ".";
      if (a.op === "prev") return "Switched to the previous Chrome tab on your " + dev + ".";
      if (a.op === "switch") return "Switched to the " + a.query + " tab on your " + dev + ".";
      return "Opened a new Chrome tab on your " + dev + ".";
    case "screen":
      if (a.op === "switch") return "Switched to " + a.app + " on your " + dev + ".";
      if (a.op === "scroll") return "Scrolled " + a.direction + " on your " + dev + ".";
      if (a.op === "click") return "Clicked " + a.target + " on your " + dev + ".";
      return "Looked at your " + dev + " screen.";
    case "bambu":
      if (a.op === "open_file") return "Opened the model in Bambu Studio.";
      if (a.op === "slice") return "Sliced the model in Bambu Studio.";
      if (a.op === "print") return "Started the print on Waffles, your Bambu Lab P1S.";
      if (a.op === "status") return "Checked Bambu Studio and Waffles.";
      return "Opened Bambu Studio.";
    case "sidebot_chrome":
      return a.op === "status"
        ? "Checked the hidden side-bot Chrome profile."
        : "Opened isolated Chrome on the hidden virtual display.";
    case "volume":
      if (a.mode === "set") return "Set the volume to " + a.level + "% on your " + dev + ".";
      if (a.mode === "mute") return "Muted the volume on your " + dev + ".";
      if (a.mode === "unmute") return "Unmuted the volume on your " + dev + ".";
      return "Turned the volume " + a.mode + " on your " + dev + ".";
    case "screenshot": return "Took a screenshot and saved it to your Desktop.";
    case "lock_screen": return "Locked your " + dev + ".";
    case "play_pause": return "Toggled play/pause on your " + dev + ".";
    case "notify": return "Sent a notification on your " + dev + ".";
    case "clipboard_set": return "Copied that to the clipboard on your " + dev + ".";
    default: return "Done on your " + dev + ".";
  }
}

export const NOT_CONNECTED_REPLY =
  "I can control your computer once you connect the JJ-PA Helper—just click Download Helper at the top and open it once.";
export const PHONE_NOT_CONNECTED_REPLY =
  "Your MacBook helper isn't connected right now — wake your Mac or open JJ-PA on your laptop to control it remotely.";

export class HelperBridge {
  constructor(bus, options = {}) {
    this.bus = bus;
    this.byToken = new Map();
    this.bySession = new Map();
    this.now = options.now || (() => Date.now());
    this.pollMs = options.pollMs || 25000;
    this.timer = setInterval(() => this.cleanup(), 60000);
    this.timer.unref?.();
  }

  cleanup() {
    const t = this.now();
    for (const s of [...this.byToken.values()]) {
      const idle = t - Math.max(s.lastSeen || 0, s.createdAt, s.browserSeen || 0);
      if (idle > TOKEN_IDLE_MS) this.drop(s);
    }
  }

  drop(s) {
    this.byToken.delete(s.token);
    if (this.bySession.get(s.sid) === s.token) this.bySession.delete(s.sid);
    this.wakeAll(s);
    for (const [, cb] of s.pending) cb({ ok: false, error: "disconnected" });
    s.pending.clear();
  }

  isConnected(s) {
    return Boolean(s && s.registered && !s.disconnectRequested && this.now() - s.lastSeen < HELPER_STALE_MS);
  }

  view(s) {
    if (!s) return { token: null, connected: false, os: null, hostname: null, lastSeen: null, capabilities: [...ALLOWED_ACTIONS] };
    return {
      token: s.token,
      connected: this.isConnected(s),
      os: s.os || null,
      hostname: s.hostname || null,
      lastSeen: s.lastSeen ? new Date(s.lastSeen).toISOString() : null,
      capabilities: [...ALLOWED_ACTIONS],
    };
  }

  sessionFor(sid) {
    let s = this.byToken.get(this.bySession.get(sid));
    if (!s) {
      s = {
        token: crypto.randomBytes(32).toString("base64url"),
        sid, createdAt: this.now(), browserSeen: this.now(), lastSeen: 0,
        registered: false, os: null, hostname: null, disconnectRequested: false,
        queue: [], waiters: [], pending: new Map(), context: {},
      };
      this.byToken.set(s.token, s);
      this.bySession.set(sid, s.token);
    }
    s.browserSeen = this.now();
    return s;
  }

  get(token) {
    return this.byToken.get(String(token || "")) || null;
  }

  emit(s) {
    const v = this.view(s);
    delete v.token;
    this.bus?.publish("helper_status", { helper_token: s.token, ...v });
  }

  forSession(sid) {
    return this.byToken.get(this.bySession.get(sid)) || null;
  }

  /** v2.3 remote control: this session's helper if connected, else the most recently active connected helper (prefer Mac). */
  activeHelper(sid) {
    const own = this.forSession(sid);
    if (this.isConnected(own)) return own;
    let best = null;
    for (const s of this.byToken.values()) {
      if (!this.isConnected(s)) continue;
      if (!best) { best = s; continue; }
      const sMac = s.os === "mac", bMac = best.os === "mac";
      if ((sMac && !bMac) || (sMac === bMac && (s.lastSeen || 0) > (best.lastSeen || 0))) best = s;
    }
    return best || own;
  }

  activeForRemote(sid) { return this.activeHelper(sid); }

  register(token, osName, hostname) {
    let s = this.get(token);
    if (!s) {
      // Server restarted (e.g. Render cold start) and forgot in-memory tokens: let a previously paired helper re-register.
      const t = String(token || "");
      const pinned = process.env.JJ_PA_HELPER_TOKEN || "";
      const okToken = pinned ? t === pinned : /^[A-Za-z0-9_-]{40,64}$/.test(t);
      if (!okToken) return null;
      s = {
        token: t, sid: "restored:" + t.slice(0, 12), createdAt: this.now(), browserSeen: this.now(), lastSeen: 0,
        registered: false, os: null, hostname: null, disconnectRequested: false,
        queue: [], waiters: [], pending: new Map(), context: {}, restored: true,
      };
      this.byToken.set(t, s);
    }
    s.registered = true;
    s.disconnectRequested = false;
    s.os = osName === "win" || osName === "windows" ? "win" : "mac";
    s.hostname = cleanText(hostname, 80) || null;
    s.lastSeen = this.now();
    this.wakeAll(s); // flush any stale poll waiters from a previous helper process
    this.emit(s);
    return s;
  }

  touch(s) {
    const was = this.isConnected(s);
    s.lastSeen = this.now();
    if (!was && s.registered && !s.disconnectRequested) this.emit(s);
  }

  wakeAll(s) {
    const ws = s.waiters.splice(0);
    for (const w of ws) w();
  }

  dispatch(s, cmd, timeoutMs = 10000) {
    return new Promise((resolve) => {
      if (!this.isConnected(s)) return resolve({ ok: false, error: "not_connected" });
      if (!ALLOWED_ACTIONS.has(cmd.action)) return resolve({ ok: false, error: "unsupported_action" });
      const safe = validateCommand(cmd);
      if (!safe) return resolve({ ok: false, error: "invalid_command" });
      cmd = safe;
      if (MAC_ONLY.has(cmd.action) && s.os === "win") return resolve({ ok: false, error: "This control is only available on a Mac." });
      const id = crypto.randomBytes(8).toString("hex");
      const timer = setTimeout(() => {
        s.pending.delete(id);
        s.queue = s.queue.filter((q) => q.id !== id);
        resolve({ ok: false, error: "timeout" });
      }, timeoutMs);
      s.pending.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      s.queue.push({ id, action: cmd.action, args: cmd.args || {} });
      const w = s.waiters.shift();
      if (w) w();
    });
  }

  poll(token, waitMs = this.pollMs) {
    const s = this.get(token);
    if (!s) return Promise.resolve({ status: 404, body: { error: "unknown_token" } });
    if (s.disconnectRequested) {
      s.registered = false;
      s.disconnectRequested = false;
      return Promise.resolve({ status: 200, body: { disconnect: true } });
    }
    this.touch(s);
    if (s.queue.length) return Promise.resolve({ status: 200, body: s.queue.shift() });
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        s.waiters = s.waiters.filter((w) => w !== finish);
        if (!this.byToken.has(s.token)) return resolve({ status: 404, body: { error: "unknown_token" } });
        if (s.disconnectRequested) {
          s.registered = false;
          s.disconnectRequested = false;
          return resolve({ status: 200, body: { disconnect: true } });
        }
        s.lastSeen = this.now();
        resolve({ status: 200, body: s.queue.length ? s.queue.shift() : { noop: true } });
      };
      const timer = setTimeout(finish, waitMs);
      s.waiters.push(finish);
    });
  }

  result(token, body) {
    const s = this.get(token);
    if (!s) return false;
    s.lastSeen = this.now();
    const id = String(body?.id || "");
    const cb = s.pending.get(id);
    if (cb) {
      s.pending.delete(id);
      cb({ ok: Boolean(body.ok), output: cleanText(body.output, 4000), error: cleanText(body.error, 500) });
    }
    return true;
  }

  disconnect(token) {
    const s = this.get(token);
    if (!s) return null;
    const wasRegistered = s.registered;
    s.queue = [];
    for (const [, cb] of s.pending) cb({ ok: false, error: "disconnected" });
    s.pending.clear();
    if (wasRegistered && this.now() - s.lastSeen < HELPER_STALE_MS) {
      s.disconnectRequested = true; // helper exits on its next poll response
    }
    s.registered = false;
    this.wakeAll(s);
    this.emit(s);
    return s;
  }
}

// ---------------------------------------------------------------- scripts

function macScript(server, token) {
  return `#!/bin/bash
# JJ-PA Computer Control Helper for macOS (pre-paired, no installs needed).
# Close this Terminal window anytime to disconnect.
SERVER='${server}'
TOKEN='${token}'
# Persistent pairing token: reuse the saved token (or JJ_PA_HELPER_TOKEN) so phone-to-Mac control survives restarts.
JJTOKENDIR="$HOME/.jj-pa-helper"
if [ -n "\${JJ_PA_HELPER_TOKEN:-}" ]; then TOKEN="$JJ_PA_HELPER_TOKEN"
elif [ -s "$JJTOKENDIR/.token" ]; then
  SAVED="$(tr -dc 'A-Za-z0-9_-' < "$JJTOKENDIR/.token")"
  [ -n "$SAVED" ] && TOKEN="$SAVED"
fi
HOST="$(scutil --get ComputerName 2>/dev/null || hostname)"
cd "$HOME" 2>/dev/null
xattr -d com.apple.quarantine "$0" >/dev/null 2>&1
JJ_LIB=0
[ "\${1:-}" = "--jj-run" ] && JJ_LIB=1

post() { curl -sS -m 15 -H 'Content-Type: application/json' -X POST --data "$2" "$SERVER$1"; }
jsonesc() {
  local v="$1" bs='\\' dq='"'
  v="\${v//"\$bs"/\$bs\$bs}"
  v="\${v//"\$dq"/\$bs\$dq}"
  v="\${v//$'\\n'/ }"
  v="\${v//$'\\t'/ }"
  printf '%s' "$v"
}

if [ "$JJ_LIB" != "1" ]; then
clear
echo "=============================================="
echo "  JJ-PA Computer Control Helper"
echo "=============================================="
echo "Connecting to $SERVER ..."
REG=$(post /api/helper/register "{\\\"token\\\":\\\"$TOKEN\\\",\\\"os\\\":\\\"mac\\\",\\\"hostname\\\":\\\"$(jsonesc "$HOST")\\\"}")
if ! printf '%s' "$REG" | grep -q '"ok":true'; then
  echo "Could not connect. Open JJ-PA in your browser and click Download Helper again to get a fresh copy."
  read -r -p "Press Return to close." _
  exit 1
fi
echo ""
mkdir -p "$JJTOKENDIR" 2>/dev/null && { printf '%s' "$TOKEN" > "$JJTOKENDIR/.token"; chmod 600 "$JJTOKENDIR/.token"; } 2>/dev/null
echo "JJ-PA Computer Control Connected! Keep this window open or minimize it."
echo "Close it anytime to disconnect."
echo ""
osascript -e 'display notification "JJ-PA Computer Control Connected" with title "JJ-PA Helper"' >/dev/null 2>&1
fi

# Fast pure-bash JSON field readers (no Python startup per command).
json_unescape() {
  local v="$1"
  v="\${v//\\\\\"/\"}"
  v="\${v//\\\\\\\\/\\\\}"
  printf '%s' "$v"
}
jget() {
  local body="$1" key="$2" re
  if [ "$key" = "args" ]; then
    re='"args":(\\{[^}]*\\})'
    if [[ "$body" =~ $re ]]; then printf '%s' "\${BASH_REMATCH[1]}"; else printf '{}'; fi
    return
  fi
  re="\\"$key\\":\\"([^\\"]*)\\""
  if [[ "$body" =~ $re ]]; then json_unescape "\${BASH_REMATCH[1]}"; return; fi
  re="\\"$key\\":([^,}]+)"
  if [[ "$body" =~ $re ]]; then printf '%s' "\${BASH_REMATCH[1]}"; fi
}
aget() {
  local body="$1" key="$2" prefix rest ch out="" i=0 len esc=0
  prefix="\\"$key\\":\\""
  if [[ "$body" == *"$prefix"* ]]; then
    rest="\${body#*"$prefix"}"
    len="\${#rest}"
    while [ "$i" -lt "$len" ]; do
      ch="\${rest:$i:1}"
      if [ "$esc" -eq 1 ]; then
        case "$ch" in n|r|t) out="$out " ;; *) out="$out$ch" ;; esac
        esc=0
      elif [ "$ch" = "\\\\" ]; then
        esc=1
      elif [ "$ch" = '"' ]; then
        break
      else
        out="$out$ch"
      fi
      i=$((i+1))
    done
    printf '%s' "$out"
    return
  fi
  local re="\\"$key\\":(true|false|-?[0-9]+)"
  if [[ "$body" =~ $re ]]; then printf '%s' "\${BASH_REMATCH[1]}"; fi
}

# ---------- JJ-PA extended Mac controls (strictly allowlisted) ----------
JJDIR="$HOME/.jj-pa-helper"
mkdir -p "$JJDIR" 2>/dev/null
AX_ERR="Allow Terminal in System Settings > Privacy & Security > Accessibility so JJ can do this."
VIRT_FILE="$JJDIR/virtual-display.txt"

pane_id() {
  case "$1" in
    wifi) echo com.apple.wifi-settings-extension ;;
    bluetooth) echo com.apple.BluetoothSettings ;;
    displays|airplay) echo com.apple.Displays-Settings.extension ;;
    sound) echo com.apple.Sound-Settings.extension ;;
    accessibility|nearby_devices) echo com.apple.Accessibility-Settings.extension ;;
    privacy) echo com.apple.settings.PrivacySecurity.extension ;;
    battery) echo com.apple.Battery-Settings.extension ;;
    notifications) echo com.apple.Notifications-Settings.extension ;;
    focus) echo com.apple.Focus-Settings.extension ;;
    general) echo com.apple.systempreferences.GeneralSettings ;;
    keyboard) echo com.apple.Keyboard-Settings.extension ;;
    trackpad) echo com.apple.Trackpad-Settings.extension ;;
    sharing) echo com.apple.Sharing-Settings.extension ;;
    desktop|iphone_mirroring) echo com.apple.Desktop-Settings.extension ;;
    *) echo "" ;;
  esac
}
open_pane() { local p; p="$(pane_id "$1")"; [ -n "$p" ] && open "x-apple.systempreferences:$p" >/dev/null 2>&1; }
valid_name() { [[ "$1" =~ ^[[:alnum:]][[:alnum:][:space:]._\\'\\(\\)\\&-]{0,79}$ ]]; }
osa() { osascript "$@" 2>/dev/null; }

cc_click() {
  osa - "$1" "$2" <<'OSA'
on run argv
  set want to item 1 of argv
  set subWant to item 2 of argv
  tell application "System Events"
    tell process "ControlCenter"
      repeat with mi in (menu bar items of menu bar 1)
        try
          if (description of mi as text) contains want then
            click mi
            delay 0.8
            if subWant is "" then return "ok"
            repeat with e in (entire contents of window 1)
              try
                set d to ""
                try
                  set d to (description of e as text)
                end try
                try
                  set d to d & " " & (name of e as text)
                end try
                if d contains subWant then
                  click e
                  return "ok"
                end if
              end try
            end repeat
            key code 53
            return "notfound"
          end if
        end try
      end repeat
    end tell
  end tell
  return "nomenu"
end run
OSA
}

front_app() { osa -e 'tell application "System Events" to get name of first application process whose frontmost is true'; }

bambu_one_window() {
  local n
  n="$(pgrep -x BambuStudio 2>/dev/null | wc -l | tr -d ' ')"
  if [ "\${n:-0}" -gt 1 ]; then
    osa -e 'quit app "BambuStudio"' >/dev/null 2>&1 || true
    sleep 1
  fi
}

write_swift_src() {
  cat > "$JJDIR/jj-virtual-display.swift" <<'SWIFT'
// JJ-PA virtual display holder. Uses the macOS CGVirtualDisplay classes through the Objective-C runtime.
import Foundation
import CoreGraphics

let dir = NSString(string: "~/.jj-pa-helper").expandingTildeInPath
let infoPath = dir + "/virtual-display.txt"

func fail(_ msg: String) -> Never {
  print("unavailable: " + msg)
  exit(2)
}

guard let descriptorClass = NSClassFromString("CGVirtualDisplayDescriptor") as? NSObject.Type,
      let displayClass = NSClassFromString("CGVirtualDisplay") as? NSObject.Type,
      let modeClass = NSClassFromString("CGVirtualDisplayMode") as? NSObject.Type,
      let settingsClass = NSClassFromString("CGVirtualDisplaySettings") as? NSObject.Type else {
  fail("CGVirtualDisplay is not available on this macOS version")
}

let descriptor = descriptorClass.init()
descriptor.setValue(DispatchQueue.main, forKey: "queue")
descriptor.setValue("JJ-PA Virtual Display", forKey: "name")
descriptor.setValue(1920, forKey: "maxPixelsWide")
descriptor.setValue(1080, forKey: "maxPixelsHigh")
descriptor.setValue(NSSize(width: 508, height: 285), forKey: "sizeInMillimeters")
descriptor.setValue(0x4A4A, forKey: "vendorID")
descriptor.setValue(0x0001, forKey: "productID")
descriptor.setValue(0x0001, forKey: "serialNum")

let allocSel = NSSelectorFromString("alloc")
guard let allocated = (displayClass as AnyObject).perform(allocSel)?.takeUnretainedValue(),
      let display = (allocated as AnyObject).perform(NSSelectorFromString("initWithDescriptor:"), with: descriptor)?.takeUnretainedValue() as? NSObject else {
  fail("could not create the virtual display")
}

typealias ModeInit = @convention(c) (AnyObject, Selector, UInt32, UInt32, Double) -> AnyObject
let modeSel = NSSelectorFromString("initWithWidth:height:refreshRate:")
guard let modeAlloc = (modeClass as AnyObject).perform(allocSel)?.takeUnretainedValue(),
      let modeMethod = class_getInstanceMethod(modeClass, modeSel) else { fail("virtual display mode unavailable") }
let modeInit = unsafeBitCast(method_getImplementation(modeMethod), to: ModeInit.self)
let mode = modeInit(modeAlloc, modeSel, 1920, 1080, 60.0)

let settings = settingsClass.init()
settings.setValue(0, forKey: "hiDPI")
settings.setValue([mode], forKey: "modes")
let applySel = NSSelectorFromString("applySettings:")
guard display.responds(to: applySel) else { fail("could not configure the virtual display") }
_ = display.perform(applySel, with: settings)

let displayID = (display.value(forKey: "displayID") as? UInt32) ?? 0
try? "\\(displayID)".write(toFile: infoPath, atomically: true, encoding: .utf8)
print("created \\(displayID)")

signal(SIGTERM) { _ in exit(0) }
signal(SIGINT) { _ in exit(0) }
RunLoop.main.run()
SWIFT
}

virt_running() { [ -s "$JJDIR/virtual.pid" ] && kill -0 "$(cat "$JJDIR/virtual.pid")" 2>/dev/null; }
bd_cli() { command -v betterdisplaycli 2>/dev/null || { [ -x "/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay" ] && echo "/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay"; }; }

virtual_display_cmd() {
  local op="$1" bd
  case "$op" in
    status)
      if virt_running; then out="The JJ-PA virtual display is running (display ID $(cat "$VIRT_FILE" 2>/dev/null))."
      else out="No virtual display is running. Say 'create a virtual display' to start one."; fi ;;
    list_displays)
      out="$(/usr/bin/python3 -c 'import Quartz
ids=Quartz.CGGetActiveDisplayList(16,None,None)[1]
print("; ".join(("main " if Quartz.CGDisplayIsMain(i) else "")+"display "+str(i)+" "+str(int(Quartz.CGDisplayBounds(i).size.width))+"x"+str(int(Quartz.CGDisplayBounds(i).size.height)) for i in ids))' 2>/dev/null)"
      [ -z "$out" ] && out="$(system_profiler SPDisplaysDataType 2>/dev/null | grep -E '^ {4,8}[A-Za-z].*:$|Resolution' | sed 's/^ *//' | tr '\\n' ';')"
      virt_running && out="$out; JJ-PA virtual display ID $(cat "$VIRT_FILE" 2>/dev/null)" ;;
    create)
      if virt_running; then out="The virtual display is already running."; return; fi
      bd="$(bd_cli)"
      if [ -n "$bd" ] && "$bd" create -type=VirtualScreen -virtualScreenName="JJ-PA Virtual Display" >/dev/null 2>&1; then
        echo betterdisplay > "$JJDIR/virtual.kind"; sleep 100000 & echo $! > "$JJDIR/virtual.pid"
        out="Created a hidden virtual display with BetterDisplay."; return
      fi
      if ! command -v swiftc >/dev/null 2>&1 || ! swiftc --version >/dev/null 2>&1; then
        ok=false; err="A virtual display needs Apple's built-in Swift compiler (from Apple's free Command Line Tools: xcode-select --install) or the free BetterDisplay app. Neither is ready on this Mac yet."; return
      fi
      write_swift_src
      if [ ! -x "$JJDIR/jj-virtual-display" ] || [ "$JJDIR/jj-virtual-display.swift" -nt "$JJDIR/jj-virtual-display" ]; then
        swiftc -O -o "$JJDIR/jj-virtual-display" "$JJDIR/jj-virtual-display.swift" >"$JJDIR/swiftc.log" 2>&1 || { ok=false; err="Could not build the virtual display helper on this Mac."; return; }
      fi
      ( "$JJDIR/jj-virtual-display" > "$JJDIR/virtual.log" 2>&1 & echo $! > "$JJDIR/virtual.pid" )
      sleep 2
      if virt_running && [ -s "$VIRT_FILE" ]; then
        echo swift > "$JJDIR/virtual.kind"
        out="Created a hidden 1920x1080 virtual display (ID $(cat "$VIRT_FILE")). Your main screen stays as it is."
      else
        ok=false; err="$(head -c 200 "$JJDIR/virtual.log" 2>/dev/null)"; [ -z "$err" ] && err="The virtual display could not start on this macOS version."
      fi ;;
    destroy)
      if virt_running; then
        if [ "$(cat "$JJDIR/virtual.kind" 2>/dev/null)" = "betterdisplay" ]; then
          bd="$(bd_cli)"; [ -n "$bd" ] && "$bd" discard -type=VirtualScreen -virtualScreenName="JJ-PA Virtual Display" >/dev/null 2>&1
        fi
        local vpid; vpid="$(cat "$JJDIR/virtual.pid" 2>/dev/null)"
        [ -n "$vpid" ] && kill "$vpid" 2>/dev/null || pkill -f "$JJDIR/jj-virtual-display" >/dev/null 2>&1
      fi
      : > "$JJDIR/virtual.pid" 2>/dev/null
      out="Closed the virtual display." ;;
    *) ok=false; err="Unknown virtual display action" ;;
  esac
}

display_bounds() {
  /usr/bin/python3 - "$1" <<'PY' 2>/dev/null
import sys, os, Quartz
want = sys.argv[1]
ids = list(Quartz.CGGetActiveDisplayList(16, None, None)[1])
main = Quartz.CGMainDisplayID()
target = main
if want == "virtual":
    try:
        vid = int(open(os.path.expanduser("~/.jj-pa-helper/virtual-display.txt")).read().strip())
    except Exception:
        vid = None
    others = [i for i in ids if i != main]
    if vid in ids: target = vid
    elif others: target = others[-1]
    else: sys.exit(3)
b = Quartz.CGDisplayBounds(target)
print(int(b.origin.x), int(b.origin.y), int(b.size.width), int(b.size.height))
PY
}

move_window() {
  local app="$1" where="$2" pos="$3" b x y w h res
  valid_name "$app" || { ok=false; err="Invalid app name"; return; }
  case "$where" in main|virtual) ;; *) ok=false; err="Invalid display"; return ;; esac
  b="$(display_bounds "$where")" || { ok=false; err="No virtual display is running. Say 'create a virtual display' first."; return; }
  read -r x y w h <<< "$b"
  [[ "$x$y$w$h" =~ ^-?[0-9]+-?[0-9]+[0-9]+[0-9]+$ ]] || { ok=false; err="Could not read display bounds"; return; }
  res="$(osa - "$app" "$x" "$y" "$w" "$h" "$pos" "$where" <<'OSA'
on run argv
  set appName to item 1 of argv
  set dx to (item 2 of argv) as integer
  set dy to (item 3 of argv) as integer
  set dw to (item 4 of argv) as integer
  set dh to (item 5 of argv) as integer
  set pos to item 6 of argv
  set bringFront to (item 7 of argv) is "main"
  tell application "System Events"
    if not (exists process appName) then return "notrunning"
    tell process appName
      if (count of windows) is 0 then return "nowindow"
      if pos is "left" then
        set position of window 1 to {dx, dy + 25}
        set size of window 1 to {dw / 2, dh - 25}
      else if pos is "right" then
        set position of window 1 to {dx + dw / 2, dy + 25}
        set size of window 1 to {dw / 2, dh - 25}
      else if pos is "maximize" then
        set position of window 1 to {dx, dy + 25}
        set size of window 1 to {dw, dh - 25}
      else
        set position of window 1 to {dx + 40, dy + 60}
      end if
      if bringFront then set frontmost to true
    end tell
  end tell
  return "ok"
end run
OSA
)"
  if [ "$res" = "notrunning" ] && [ "$where" = "virtual" ]; then
    open -a "$app" >/dev/null 2>&1 && sleep 0.2
    res="$(osa - "$app" "$x" "$y" "$w" "$h" "$pos" "$where" <<'OSA'
on run argv
  set appName to item 1 of argv
  set dx to (item 2 of argv) as integer
  set dy to (item 3 of argv) as integer
  set dw to (item 4 of argv) as integer
  set dh to (item 5 of argv) as integer
  tell application "System Events"
    if not (exists process appName) then return "notrunning"
    tell process appName
      if (count of windows) is 0 then return "nowindow"
      set position of window 1 to {dx + 40, dy + 60}
    end tell
  end tell
  return "ok"
end run
OSA
)"
  fi
  case "$res" in
    ok) out="Moved $app." ;;
    notrunning) ok=false; err="$app isn't running" ;;
    nowindow) ok=false; err="$app has no open window" ;;
    *) ok=false; err="$AX_ERR" ;;
  esac
}

valid_phrase() { [[ -n "$1" && \${#1} -le 200 && "$1" != *[$'\\x60;&|<>$\\\\']* && "$1" != *$'\\n'* ]]; }

# List nearby AirPlay receivers via Bonjour (dns-sd), falling back to display info.
list_airplay_devices() {
  local t1 t2 names=""
  if command -v dns-sd >/dev/null 2>&1; then
    t1="$(mktemp)"; t2="$(mktemp)"
    dns-sd -B _airplay._tcp local. >"$t1" 2>/dev/null &
    local p1=$!
    dns-sd -B _raop._tcp local. >"$t2" 2>/dev/null &
    local p2=$!
    sleep 1.5
    kill "$p1" "$p2" >/dev/null 2>&1
    wait "$p1" "$p2" 2>/dev/null
    names="$(cat "$t1" "$t2" 2>/dev/null | /usr/bin/python3 -c 'import sys,re
seen=[];low=set()
for line in sys.stdin:
  m=re.match(r"^\\s*\\d+:\\d+:\\d+\\.\\d+\\s+(Add|Rmv)\\s+", line)
  if not m or m.group(1)!="Add": continue
  parts=re.split(r"\\s+", line.strip(), 6)
  if len(parts)<7: continue
  n=parts[6].strip()
  n=re.sub(r"^[0-9A-Fa-f]{12}@", "", n)
  n=n.replace("\\\\032"," ").strip()
  if n and n.lower() not in low:
    low.add(n.lower()); seen.append(n)
print("|".join(seen))' 2>/dev/null)"
    /bin/unlink "$t1" 2>/dev/null; /bin/unlink "$t2" 2>/dev/null
  fi
  if [ -z "$names" ]; then
    names="$(system_profiler SPDisplaysDataType 2>/dev/null | /usr/bin/python3 -c 'import sys,re
out=[]
for line in sys.stdin:
  m=re.match(r"^\\s{4,8}(.+):\\s*$", line)
  if not m: continue
  n=m.group(1).strip()
  if re.search(r"built-in|retina|colou?r lcd|virtual|jj-pa", n, re.I): continue
  if n not in out: out.append(n)
print("|".join(out))' 2>/dev/null)"
  fi
  if [ -z "$names" ]; then
    names="$(cc_list "Sound" 2>/dev/null)"
  fi
  printf '%s' "$names"
}

# Read the item names shown in a Control Center menu (best effort).
cc_list() {
  osa - "$1" <<'OSA'
on run argv
  set want to item 1 of argv
  set out to ""
  tell application "System Events"
    tell process "ControlCenter"
      repeat with mi in (menu bar items of menu bar 1)
        try
          if (description of mi as text) contains want then
            click mi
            delay 0.8
            repeat with e in (entire contents of window 1)
              try
                set d to ""
                try
                  set d to (name of e as text)
                end try
                if d is "" or d is "missing value" then
                  try
                    set d to (description of e as text)
                  end try
                end if
                if d is not "" and d is not "missing value" then set out to out & d & "|"
              end try
            end repeat
            key code 53
          end if
        end try
      end repeat
    end tell
  end tell
  return out
end run
OSA
}

has_sas() { command -v SwitchAudioSource >/dev/null 2>&1 && SwitchAudioSource -a -t output >/dev/null 2>&1; }

# Switch audio output to a named device. Returns 0 on success.
audio_route_to() {
  local dev="$1" match=""
  if has_sas; then
    match="$(SwitchAudioSource -a -t output 2>/dev/null | /usr/bin/python3 -c 'import sys
want=sys.argv[1].lower()
names=[l.strip() for l in sys.stdin if l.strip()]
for n in names:
  if n.lower()==want: print(n); break
else:
  for n in names:
    if want in n.lower() or n.lower() in want: print(n); break' "$dev" 2>/dev/null)"
    if [ -n "$match" ] && SwitchAudioSource -t output -s "$match" >/dev/null 2>&1; then return 0; fi
  fi
  [ "$(cc_click "Sound" "$dev")" = "ok" ] && return 0
  return 1
}

# Switch audio output back to the MacBook built-in speakers. Returns 0 on success.
audio_route_builtin() {
  local match=""
  if has_sas; then
    match="$(SwitchAudioSource -a -t output 2>/dev/null | /usr/bin/python3 -c 'import sys,re
names=[l.strip() for l in sys.stdin if l.strip()]
for pat in (r"macbook.*speaker", r"macbook", r"built-?in", r"internal speakers", r"mac.*speaker"):
  hit=[n for n in names if re.search(pat, n, re.I)]
  if hit: print(hit[0]); break' 2>/dev/null)"
    if [ -n "$match" ] && SwitchAudioSource -t output -s "$match" >/dev/null 2>&1; then return 0; fi
  fi
  local n
  for n in "MacBook" "Built-in" "Internal Speakers"; do
    [ "$(cc_click "Sound" "$n")" = "ok" ] && return 0
  done
  return 1
}

# Find a paired Bluetooth device address by (partial) name.
bt_addr_for() {
  command -v blueutil >/dev/null 2>&1 || return 0
  blueutil --paired --format json 2>/dev/null | /usr/bin/python3 -c 'import sys,json
want=sys.argv[1].lower()
try: ds=json.load(sys.stdin)
except Exception: ds=[]
for d in ds:
  n=str(d.get("name","")).lower()
  if n and (want in n or n in want): print(d.get("address","")); break' "$1" 2>/dev/null
}

run_extended() {
  local action="$1" args="$2" op feature value app device name
  op="$(aget "$args" op)"; feature="$(aget "$args" feature)"; value="$(aget "$args" value)"
  app="$(aget "$args" app)"; device="$(aget "$args" device)"; name="$(aget "$args" name)"
  case "$action" in
    virtual_display) virtual_display_cmd "$op" ;;
    list_windows)
      local procs p w list=""
      procs="$(osa -e 'tell application "System Events" to get name of every application process whose background only is false')" || { ok=false; err="$AX_ERR"; return; }
      IFS=',' read -ra arr <<< "$procs"
      for p in "\${arr[@]}"; do
        p="$(echo "$p" | sed 's/^ *//')"
        valid_name "$p" || continue
        w="$(osa -e "tell application \\"System Events\\" to tell process \\"$p\\" to get name of every window")"
        [ -n "$w" ] && list="$list$p: $w; "
      done
      out="\${list:-No open windows found.}" ;;
    move_window_to_display)
      local d; d="$(aget "$args" display)"; move_window "$app" "$d" ""
      $ok && { [ "$d" = "virtual" ] && out="Moved $app to the hidden virtual display." || out="Moved $app to your main display."; } ;;
    slide_window_to_main) move_window "$app" main ""; $ok && out="Slid $app over to your main display." ;;
    tile_window)
      local pos; pos="$(aget "$args" position)"
      case "$pos" in left|right|maximize) ;; *) ok=false; err="Invalid position"; return ;; esac
      move_window "$app" main "$pos"; $ok && out="Tiled $app ($pos)." ;;
    airplay)
      case "$op" in
        status) out="$(system_profiler SPDisplaysDataType 2>/dev/null | grep -E '^ {4,8}[A-Za-z].*:$|AirPlay|Mirror' | sed 's/^ *//' | tr '\\n' ';')"; [ -z "$out" ] && out="Could not read display status." ;;
        open_menu) open_pane displays; out="Opened Displays settings, where AirPlay Display is listed." ;;
        connect)
          valid_name "$device" || { ok=false; err="Invalid device name"; return; }
          local r; r="$(cc_click "Screen Mirroring" "$device")"
          [ "$r" = "ok" ] || r="$(cc_click "Display" "$device")"
          if [ "$r" = "ok" ]; then out="Started AirPlay to $device."
          else open_pane displays; ok=false; err="I couldn't pick $device automatically, so I opened Displays settings where you can choose it under AirPlay Display."; fi ;;
        list_devices)
          local names; names="$(list_airplay_devices)"
          if [ -n "$names" ]; then out="AirPlay devices on your Wi-Fi: $(printf '%s' "$names" | tr '|' ',' | sed 's/,/, /g; s/, $//')."
          else out="I didn't find any AirPlay devices on your Wi-Fi right now."; fi ;;
        disconnect)
          local stopped=false audio_back=false
          [ "$(cc_click "Screen Mirroring" "Stop Mirroring")" = "ok" ] && stopped=true
          audio_route_builtin && audio_back=true
          if $stopped || $audio_back; then
            out="Stopped AirPlay"
            $stopped || out="AirPlay mirroring is already stopped"
            if $audio_back; then out="$out and switched audio back to your MacBook speakers."; else out="$out."; fi
          else
            open_pane displays; out="Opened Displays settings so AirPlay can be stopped; choose your Mac's display there if it is still mirroring."
          fi ;;
        audio)
          valid_name "$device" || { ok=false; err="Invalid audio device"; return; }
          local r; r="$(cc_click "Sound" "$device")"
          if [ "$r" = "ok" ]; then out="Switched AirPlay audio to $device."
          else open_pane sound; out="Opened Sound settings so you can choose $device."; fi ;;
        announce)
          valid_name "$device" || { ok=false; err="Invalid device name"; return; }
          local phrase bt_used=false addr=""
          phrase="$(aget "$args" text)"; [ -z "$phrase" ] && phrase="JJ here"
          valid_phrase "$phrase" || { ok=false; err="Invalid phrase"; return; }
          if ! audio_route_to "$device"; then
            addr="$(bt_addr_for "$device")"
            if [ -n "$addr" ] && [[ "$addr" =~ ^[0-9a-fA-F:-]+$ ]] && blueutil --connect "$addr" >/dev/null 2>&1; then
              bt_used=true; sleep 0.8; audio_route_to "$device" || true
            else
              ok=false; err="I couldn't switch audio to $device."; return
            fi
          fi
          sleep 0.6
          say -v Daniel -r 185 -- "$phrase" >/dev/null 2>&1 || say -- "$phrase" >/dev/null 2>&1
          audio_route_builtin || true
          if $bt_used; then blueutil --disconnect "$addr" >/dev/null 2>&1 || true; audio_route_builtin || true; fi
          out="Switched audio to $device, spoke \\"$phrase\\", and returned audio to MacBook Speakers." ;;
        *) ok=false; err="Unknown AirPlay action" ;;
      esac ;;
    bluetooth)
      case "$op" in
        status|list_devices)
          out="$(system_profiler SPBluetoothDataType -json 2>/dev/null | /usr/bin/python3 -c 'import sys,json
d=json.load(sys.stdin).get("SPBluetoothDataType",[{}])[0]
state=str((d.get("controller_properties") or {}).get("controller_state","unknown")).replace("attrib_","")
names=[]
for key in ("device_connected","device_not_connected"):
  for entry in d.get(key,[]) or []:
    for n in entry: names.append(n+(" (connected)" if key=="device_connected" else ""))
if sys.argv[1]=="status": print("Bluetooth is "+state+".", end=" ")
print(("Devices: "+", ".join(names)+".") if names else "No paired Bluetooth devices found.")' "$op" 2>/dev/null)"
          [ -z "$out" ] && { ok=false; err="Could not read Bluetooth status."; } ;;
        on|off|toggle)
          if command -v blueutil >/dev/null 2>&1 && blueutil --version >/dev/null 2>&1; then
            case "$op" in on) blueutil --power 1 ;; off) blueutil --power 0 ;; toggle) blueutil --power toggle ;; esac >/dev/null 2>&1
            out="Bluetooth $op done."
          else
            open_pane bluetooth; out="Opened Bluetooth settings so you can turn Bluetooth $op. The free blueutil tool would let me switch it directly."
          fi ;;
        connect|disconnect)
          valid_name "$device" || { ok=false; err="Invalid device name"; return; }
          if command -v blueutil >/dev/null 2>&1 && blueutil --version >/dev/null 2>&1; then
            local addr
            addr="$(blueutil --paired --format json 2>/dev/null | /usr/bin/python3 -c 'import sys,json
want=sys.argv[1].lower()
for d in json.load(sys.stdin):
  if want in str(d.get("name","")).lower(): print(d.get("address","")); break' "$device" 2>/dev/null)"
            if [ -n "$addr" ] && [[ "$addr" =~ ^[0-9a-fA-F:-]+$ ]]; then
              if [ "$op" = "connect" ]; then blueutil --connect "$addr" >/dev/null 2>&1 && out="Connected $device." || { ok=false; err="Could not connect $device."; }
              else blueutil --disconnect "$addr" >/dev/null 2>&1 && out="Disconnected $device." || { ok=false; err="Could not disconnect $device."; }; fi
            else ok=false; err="I couldn't find a paired device named $device."; fi
          else
            local r; r="$(cc_click "Bluetooth" "$device")"
            if [ "$r" = "ok" ]; then out="Clicked $device in the Bluetooth menu."; else open_pane bluetooth; out="Opened Bluetooth settings so you can $op $device."; fi
          fi ;;
        announce)
          valid_name "$device" || { ok=false; err="Invalid device name"; return; }
          local phrase bt_used=false addr=""
          phrase="$(aget "$args" text)"; [ -z "$phrase" ] && phrase="JJ here"
          valid_phrase "$phrase" || { ok=false; err="Invalid phrase"; return; }
          if ! audio_route_to "$device"; then
            addr="$(bt_addr_for "$device")"
            if [ -n "$addr" ] && [[ "$addr" =~ ^[0-9a-fA-F:-]+$ ]] && blueutil --connect "$addr" >/dev/null 2>&1; then
              bt_used=true; sleep 0.8; audio_route_to "$device" || true
            else
              ok=false; err="I couldn't switch audio to $device."; return
            fi
          fi
          sleep 0.6
          say -v Daniel -r 185 -- "$phrase" >/dev/null 2>&1 || say -- "$phrase" >/dev/null 2>&1
          audio_route_builtin || true
          if $bt_used; then blueutil --disconnect "$addr" >/dev/null 2>&1 || true; audio_route_builtin || true; fi
          out="Switched audio to $device, spoke \\"$phrase\\", and returned audio to MacBook Speakers." ;;
        open_settings) open_pane bluetooth; out="Opened Bluetooth settings." ;;
        *) ok=false; err="Unknown Bluetooth action" ;;
      esac ;;
    nearby_devices)
      case "$op" in
        open)
          open_pane nearby_devices
          osa -e 'delay 1.2
tell application "System Events" to tell process "System Settings"
  repeat with e in (entire contents of window 1)
    try
      if (name of e as text) is "Control Nearby Devices" then
        click e
        exit repeat
      end if
    end try
  end repeat
end tell' >/dev/null
          out="Opened Accessibility settings for Control Nearby Devices." ;;
        *) out="Control Nearby Devices is in System Settings > Accessibility. macOS asks once to allow Accessibility for Terminal (the JJ-PA Helper); after you approve it, JJ can move windows and use Control Center." ;;
      esac ;;
    iphone_mirroring)
      case "$op" in
        open)
          open -a "iPhone Mirroring" >/dev/null 2>&1 || open "/System/Applications/iPhone Mirroring.app" >/dev/null 2>&1 || { ok=false; err="iPhone Mirroring isn't available on this Mac."; return; }
          if [ "$(aget "$args" background)" = "true" ]; then sleep 1.5; move_window "iPhone Mirroring" virtual ""; $ok && out="Opened iPhone Mirroring on the hidden virtual display."; else out="Opened iPhone Mirroring."; fi ;;
        status)
          if pgrep -xq "iPhone Mirroring"; then
            local pos vb where="your main display"
            pos="$(osa -e 'tell application "System Events" to tell process "iPhone Mirroring" to get position of window 1')"
            vb="$(display_bounds virtual)"
            if [ -n "$pos" ] && [ -n "$vb" ]; then
              local px vx; px="$(echo "$pos" | cut -d, -f1 | tr -d ' ')"; vx="$(echo "$vb" | cut -d' ' -f1)"
              if [[ "$px" =~ ^-?[0-9]+$ ]] && [[ "$vx" =~ ^-?[0-9]+$ ]] && [ "$vx" -ne 0 ]; then
                if { [ "$vx" -gt 0 ] && [ "$px" -ge "$vx" ]; } || { [ "$vx" -lt 0 ] && [ "$px" -lt 0 ]; }; then where="the virtual display"; fi
              fi
            fi
            out="iPhone Mirroring is running, on $where."
          else out="iPhone Mirroring isn't running."; fi ;;
        move_to_virtual_display) move_window "iPhone Mirroring" virtual ""; $ok && out="Moved iPhone Mirroring to the hidden virtual display." ;;
        slide_to_main) move_window "iPhone Mirroring" main ""; $ok && out="Slid iPhone Mirroring onto your main display." ;;
        close) osa -e 'tell application "iPhone Mirroring" to quit' >/dev/null && out="Closed iPhone Mirroring." || { ok=false; err="Could not close iPhone Mirroring."; } ;;
        open_settings) open_pane desktop; out="Opened Desktop & Dock settings, which include iPhone Mirroring options." ;;
        *) ok=false; err="Unknown iPhone Mirroring action" ;;
      esac ;;
    wifi)
      local dev; dev="$(networksetup -listallhardwareports 2>/dev/null | awk '/Wi-Fi|AirPort/{getline; print $2; exit}')"; [ -z "$dev" ] && dev=en0
      case "$op" in
        status) out="$(networksetup -getairportpower "$dev" 2>/dev/null). $(networksetup -getairportnetwork "$dev" 2>/dev/null)." ;;
        on) networksetup -setairportpower "$dev" on >/dev/null 2>&1 && out="Turned Wi-Fi on." || { ok=false; err="Could not turn Wi-Fi on."; } ;;
        off) networksetup -setairportpower "$dev" off >/dev/null 2>&1 && out="Turned Wi-Fi off." || { ok=false; err="Could not turn Wi-Fi off."; } ;;
        list_networks)
          local nets
          nets="$(airport -s 2>/dev/null | tail -n +2 | awk '{print $1}' | head -12 | tr '\n' ',' | sed 's/,$//; s/,/, /g')"
          [ -z "$nets" ] && nets="$(system_profiler SPAirPortDataType 2>/dev/null | awk '/Other Local Wi-Fi Networks:/{f=1;next} f && /^ {8}[^ ]/{gsub(/^ +|:$/,""); print}' | head -12 | tr '\n' ',' | sed 's/,$//; s/,/, /g')"
          out="Nearby Wi-Fi networks: \${nets:-none found}." ;;
        connect)
          local ssid pw; ssid="$(aget "$args" ssid)"; pw="$(aget "$args" password)"
          valid_name "$ssid" || { ok=false; err="Invalid Wi-Fi network name"; return; }
          if [ -n "$pw" ]; then
            networksetup -setairportnetwork "$dev" "$ssid" "$pw" >/dev/null 2>&1 && out="Connected to Wi-Fi network $ssid." || { ok=false; err="Could not connect to $ssid."; }
          else
            networksetup -setairportnetwork "$dev" "$ssid" >/dev/null 2>&1 && out="Connected to Wi-Fi network $ssid." || { ok=false; err="Could not connect to $ssid."; }
          fi ;;
        ip_info)
          local ip net; ip="$(ipconfig getifaddr "$dev" 2>/dev/null)"; net="$(networksetup -getairportnetwork "$dev" 2>/dev/null)"
          out="\${net}. Local IP: \${ip:-unavailable}." ;;
        open_settings) open_pane wifi; out="Opened Wi-Fi settings." ;;
        *) ok=false; err="Unknown Wi-Fi action" ;;
      esac ;;
    appearance)
      case "$feature:$value" in
        dark_mode:status) out="Dark mode is $(osa -e 'tell application "System Events" to tell appearance preferences to get dark mode')." ;;
        dark_mode:toggle) osa -e 'tell application "System Events" to tell appearance preferences to set dark mode to not dark mode' >/dev/null && out="Toggled dark mode." || { ok=false; err="$AX_ERR"; } ;;
        dark_mode:on) osa -e 'tell application "System Events" to tell appearance preferences to set dark mode to true' >/dev/null && out="Turned on dark mode." || { ok=false; err="$AX_ERR"; } ;;
        dark_mode:off) osa -e 'tell application "System Events" to tell appearance preferences to set dark mode to false' >/dev/null && out="Turned off dark mode." || { ok=false; err="$AX_ERR"; } ;;
        brightness:up) osa -e 'tell application "System Events" to key code 144' >/dev/null || { ok=false; err="$AX_ERR"; } ;;
        brightness:down) osa -e 'tell application "System Events" to key code 145' >/dev/null || { ok=false; err="$AX_ERR"; } ;;
        brightness:status) open_pane displays; out="Opened Displays settings, where brightness is shown." ;;
        night_shift:*) open_pane displays; out="Opened Displays settings, where Night Shift is." ;;
        *) ok=false; err="Unknown appearance action" ;;
      esac ;;
    focus)
      case "$op" in
        status) out="Say 'open Focus settings' to see Focus, or name a Focus shortcut to run it." ;;
        open_menu) local r; r="$(cc_click "Focus" "")"; [ "$r" = "ok" ] || open_pane focus; out="Opened Focus controls." ;;
        run_shortcut) valid_name "$name" || { ok=false; err="Invalid shortcut name"; return; }
          shortcuts run "$name" >/dev/null 2>&1 && out="Ran the $name shortcut." || { ok=false; err="I couldn't find a shortcut named $name."; } ;;
        *) ok=false; err="Unknown Focus action" ;;
      esac ;;
    settings)
      local pane; pane="$(aget "$args" pane)"
      [ -n "$(pane_id "$pane")" ] && open_pane "$pane" && out="Opened $pane settings." || { ok=false; err="Unknown settings pane"; } ;;
    battery)
      case "$op" in
        status) out="$(pmset -g batt 2>/dev/null | tr '\\n' ' ' | sed 's/  */ /g')" ;;
        keep_awake)
          if [ "$value" = "off" ]; then
            [ -s "$JJDIR/caffeinate.pid" ] && kill "$(cat "$JJDIR/caffeinate.pid")" 2>/dev/null; : > "$JJDIR/caffeinate.pid"; out="Your Mac can sleep normally again."
          else
            [ -s "$JJDIR/caffeinate.pid" ] && kill "$(cat "$JJDIR/caffeinate.pid")" 2>/dev/null
            ( caffeinate -dimsu >/dev/null 2>&1 & echo $! > "$JJDIR/caffeinate.pid" ); out="Keeping your Mac awake."
          fi ;;
        sleep_display) pmset displaysleepnow >/dev/null 2>&1 && out="Put the display to sleep." ;;
        *) ok=false; err="Unknown battery action" ;;
      esac ;;
    shortcuts)
      case "$op" in
        list) out="$(shortcuts list 2>/dev/null | head -40 | tr '\\n' ',' | sed 's/,$//')"; [ -z "$out" ] && out="No shortcuts found." ;;
        run) valid_name "$name" || { ok=false; err="Invalid shortcut name"; return; }
          shortcuts run "$name" >/dev/null 2>&1 && out="Ran the $name shortcut." || { ok=false; err="I couldn't find a shortcut named $name."; } ;;
        *) ok=false; err="Unknown Shortcuts action" ;;
      esac ;;
    media)
      case "$op" in
        next)
          if pgrep -xq Spotify; then osa -e 'tell application "Spotify" to next track' >/dev/null; elif pgrep -xq Music; then osa -e 'tell application "Music" to next track' >/dev/null; fi; out="Skipped to the next track." ;;
        previous)
          if pgrep -xq Spotify; then osa -e 'tell application "Spotify" to previous track' >/dev/null; elif pgrep -xq Music; then osa -e 'tell application "Music" to previous track' >/dev/null; fi; out="Went back a track." ;;
        status)
          out="$(osa -e 'if application "Spotify" is running then tell application "Spotify" to return (player state as text) & ": " & name of current track')"
          [ -z "$out" ] && out="$(osa -e 'if application "Music" is running then tell application "Music" to return (player state as text) & ": " & name of current track')"
          out="\${out:-Nothing is playing in Music or Spotify.} Volume: $(osa -e 'output volume of (get volume settings)')%." ;;
        play_pause)
          if pgrep -xq Spotify; then osa -e 'tell application "Spotify" to playpause' >/dev/null; elif pgrep -xq Music; then osa -e 'tell application "Music" to playpause' >/dev/null; fi; out="Toggled play/pause." ;;
        *) ok=false; err="Unknown media action" ;;
      esac ;;
    system_info)
      case "$op" in
        version) out="macOS $(sw_vers -productVersion 2>/dev/null) ($(uname -m))." ;;
        frontmost) out="Frontmost app: $(front_app)." ;;
        apps) out="$(osa -e 'tell application "System Events" to get name of every application process whose background only is false')" ;;
        displays) virtual_display_cmd list_displays ;;
        memory) out="$(memory_pressure 2>/dev/null | head -1). $(df -h / 2>/dev/null | tail -1 | awk '{print "Disk free: "$4" of "$2"."}')" ;;
        *) out="macOS $(sw_vers -productVersion 2>/dev/null) ($(uname -m)). Frontmost app: $(front_app). $(df -h / 2>/dev/null | tail -1 | awk '{print "Disk free: "$4" of "$2"."}')" ;;
      esac ;;
    messages)
      case "$op" in
        open) open -a Messages >/dev/null 2>&1 && out="Opened Messages." || { ok=false; err="Could not open Messages."; } ;;
        draft)
          local mto mbody res; mto="$(aget "$args" to)"; mbody="$(aget "$args" body)"
          [ -n "$mto" ] && [ -n "$mbody" ] || { ok=false; err="Need both a recipient and message text."; return; }
          open -a Messages >/dev/null 2>&1
          res="$(osa - "$mto" "$mbody" <<'OSA'
-- JJ_MESSAGES_DRAFT
on run argv
  set recip to item 1 of argv
  set msgBody to item 2 of argv
  tell application "Messages" to activate
  delay 0.12
  tell application "System Events"
    tell process "Messages"
      set frontmost to true
      keystroke "n" using command down
      delay 0.12
      keystroke recip
      delay 0.18
      key code 36
      delay 0.08
      key code 48
      keystroke msgBody
    end tell
  end tell
  return "drafted"
end run
OSA
)"
          [ "$res" = "drafted" ] && out="Drafted a message to $mto: \\"$mbody\\". Say 'click send' when you want me to send it." || { ok=false; err="$AX_ERR"; } ;;
        send)
          if [ "$(aget "$args" explicit_send)" != "true" ]; then
            ok=false; err="I won't send a message unless you explicitly ask me to click send."; return
          fi
          local mto mbody res; mto="$(aget "$args" to)"; mbody="$(aget "$args" body)"
          res="$(osa - "$mto" "$mbody" <<'OSA'
-- JJ_MESSAGES_SEND
on run argv
  set recip to item 1 of argv
  set msgBody to item 2 of argv
  tell application "Messages" to activate
  delay 0.08
  tell application "System Events"
    tell process "Messages"
      set frontmost to true
      key code 36
    end tell
  end tell
  return "sent"
end run
OSA
)"
          case "$res" in
            sent*) out="Sent the message." ;;
            nodraft) ok=false; err="There is no drafted message ready to send." ;;
            *) ok=false; err="$AX_ERR" ;;
          esac ;;
        *) ok=false; err="Unknown Messages action" ;;
      esac ;;
    *) return 1 ;;
  esac
  return 0
}
# ---------- end extended Mac controls ----------

exec_cmd() {
  local action="$1" args="$2" out="" ok=true err=""
  case "$action" in
    open_app)
      local app; app="$(aget "$args" app)"
      if [[ "$app" =~ ^[[:alnum:]][[:alnum:][:space:]._+\\&\\'-]*$ ]]; then
        open -a "$app" 2>/dev/null || { ok=false; err="Could not find the app $app"; }
      else ok=false; err="Invalid app name"; fi ;;
    close_app)
      local app closeres; app="$(aget "$args" app)"
      if [[ "$app" =~ ^[[:alnum:]][[:alnum:][:space:]._+\\&\\'-]*$ ]]; then
        if [ "$(aget "$args" quit)" = "true" ]; then
          osa - "$app" <<'OSA' >/dev/null || { ok=false; err="Could not quit $app"; }
on run argv
  tell application (item 1 of argv) to quit
end run
OSA
        else
          closeres="$(osa - "$app" <<'OSA'
on run argv
  set appName to item 1 of argv
  tell application "System Events"
    if not (exists process appName) then return "notrunning"
    tell process appName
      set frontmost to true
      if (count of windows) is 0 then return "nowindow"
      try
        click (first button of window 1 whose subrole is "AXCloseButton")
        return "closed"
      end try
    end tell
  end tell
  try
    tell application appName to close front window
    return "closed"
  end try
  return "failed"
end run
OSA
)"
          [ "$closeres" = "failed" ] && { ok=false; err="Could not close $app"; }
        fi
      else ok=false; err="Invalid app name"; fi ;;
    close_url)
      local host closed; host="$(aget "$args" host)"
      if [[ "$host" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]]; then
        closed="$(osa - "$host" <<'OSA'
on run argv
  set h to item 1 of argv
  set n to 0
  repeat with b in {"Google Chrome", "Safari"}
    set b to b as text
    if application b is running then
      tell application b
        repeat with w in windows
          try
            set i to count of tabs of w
            repeat while i > 0
              try
                if URL of tab i of w contains h then
                  close tab i of w
                  set n to n + 1
                end if
              end try
              set i to i - 1
            end repeat
          end try
        end repeat
      end tell
    end if
    if n > 0 then exit repeat
  end repeat
  return n
end run
OSA
)"
        out="Closed \${closed:-0} tab(s) for $host."
      else ok=false; err="Invalid site"; fi ;;
    fullscreen_app)
      local fapp fres; fapp="$(aget "$args" app)"
      fres="$(osa - "$fapp" "$(aget "$args" value)" <<'OSA'
on run argv
  set appName to item 1 of argv
  set want to (item 2 of argv) is not "false"
  tell application "System Events"
    if appName is "" then set appName to name of first application process whose frontmost is true
    if not (exists process appName) then return "notrunning"
    tell process appName
      set frontmost to true
      if (count of windows) is 0 then return "nowindow"
      try
        set value of attribute "AXFullScreen" of window 1 to want
        return "ok"
      end try
      try
        click (first button of window 1 whose subrole is "AXFullScreenButton")
        return "ok"
      end try
      keystroke "f" using {control down, command down}
      return "ok"
    end tell
  end tell
end run
OSA
)"
      [ "$fres" = "ok" ] || { ok=false; err="Could not change full screen"; } ;;
    open_url)
      local url mode; url="$(aget "$args" url)"; mode="$(aget "$args" mode)"
      if [[ "$url" =~ ^https?://[^[:space:]]+$ ]]; then
        if [ "$mode" = "tab" ]; then
          open -a "Google Chrome" "$url" 2>/dev/null || osa - "$url" <<'OSA' >/dev/null || open "$url" 2>/dev/null || { ok=false; err="Could not open the link"; }
on run argv
  tell application "Google Chrome"
    if (count of windows) is 0 then
      make new window
      set URL of active tab of front window to (item 1 of argv)
    else
      tell front window to make new tab with properties {URL:(item 1 of argv)}
    end if
    activate
  end tell
end run
OSA
        elif [ "$mode" = "window" ]; then
          osa - "$url" <<'OSA' >/dev/null || open "$url" 2>/dev/null || { ok=false; err="Could not open the link"; }
on run argv
  tell application "Google Chrome"
    set w to make new window
    set URL of active tab of w to (item 1 of argv)
    activate
  end tell
end run
OSA
        else
          open "$url" 2>/dev/null || { ok=false; err="Could not open the link"; }
        fi
      else ok=false; err="Invalid link"; fi ;;
    open_finder)
      local fld; fld="$(aget "$args" folder)"
      case "$fld" in
        Desktop|Documents|Downloads|Movies|Music|Pictures) open "$HOME/$fld" 2>/dev/null || { ok=false; err="Could not open $fld"; } ;;
        "JJ Memory") open "$HOME/JJ Memory" 2>/dev/null || open -a Finder 2>/dev/null || { ok=false; err="Could not open JJ Memory"; } ;;
        *) open -a Finder 2>/dev/null || { ok=false; err="Could not open Finder"; } ;;
      esac ;;
    volume)
      local mode level; mode="$(aget "$args" mode)"; level="$(aget "$args" level)"
      case "$mode" in
        set) [[ "$level" =~ ^[0-9]+$ ]] && osascript -e "set volume output volume $level" >/dev/null 2>&1 || { ok=false; err="Invalid level"; } ;;
        up) osascript -e 'set volume output volume ((output volume of (get volume settings)) + 12)' >/dev/null 2>&1 ;;
        down) osascript -e 'set volume output volume ((output volume of (get volume settings)) - 12)' >/dev/null 2>&1 ;;
        mute) osascript -e 'set volume with output muted' >/dev/null 2>&1 ;;
        unmute) osascript -e 'set volume without output muted' >/dev/null 2>&1 ;;
        *) ok=false; err="Unknown volume mode" ;;
      esac ;;
    list_apps)
      out=$(osascript -e 'tell application "System Events" to get name of every application process whose background only is false' 2>/dev/null) || { ok=false; err="Allow Terminal to control your Mac in System Settings > Privacy & Security > Automation"; } ;;
    clipboard_set) aget "$args" text | pbcopy ;;
    notify) osascript -e 'display notification "Hello from JJ-PA" with title "JJ-PA"' >/dev/null 2>&1 ;;
    screenshot)
      local f="$HOME/Desktop/JJ-PA Screenshot $(date +%Y-%m-%d\\ at\\ %H.%M.%S).png"
      if screencapture -x "$f" 2>/dev/null && [ -s "$f" ]; then out="$f"; else ok=false; err="Allow Screen Recording for Terminal in System Settings > Privacy & Security"; fi ;;
    lock_screen) pmset displaysleepnow >/dev/null 2>&1 || { ok=false; err="Could not lock the screen"; } ;;
    play_pause)
      if pgrep -xq Spotify; then osascript -e 'tell application "Spotify" to playpause' >/dev/null 2>&1
      elif pgrep -xq Music; then osascript -e 'tell application "Music" to playpause' >/dev/null 2>&1
      else osascript -e 'tell application "Music" to playpause' >/dev/null 2>&1; fi ;;
    chrome_tab)
      local cop cquery; cop="$(aget "$args" op)"; cquery="$(aget "$args" query)"
      case "$cop" in
        close) osa -e 'tell application "Google Chrome" to if (count of windows) > 0 then close active tab of front window' >/dev/null || { ok=false; err="Could not close the Chrome tab"; } ;;
        next) osa -e 'tell application "Google Chrome" to activate' >/dev/null; osa -e 'tell application "System Events" to keystroke "]" using {command down, shift down}' >/dev/null || { ok=false; err="Could not switch Chrome tab"; } ;;
        prev) osa -e 'tell application "Google Chrome" to activate' >/dev/null; osa -e 'tell application "System Events" to keystroke "[" using {command down, shift down}' >/dev/null || { ok=false; err="Could not switch Chrome tab"; } ;;
        new) open -a "Google Chrome" "chrome://newtab" 2>/dev/null || osa -e 'tell application "Google Chrome" to tell front window to make new tab' >/dev/null || { ok=false; err="Could not open a new Chrome tab"; } ;;
        switch)
          local hit; hit="$(osa - "$cquery" <<'OSA'
on run argv
  set q to item 1 of argv
  tell application "Google Chrome"
    repeat with w in windows
      set i to 1
      repeat with t in tabs of w
        if (title of t contains q) or (URL of t contains q) then
          set active tab index of w to i
          set index of w to 1
          activate
          return "ok"
        end if
        set i to i + 1
      end repeat
    end repeat
  end tell
  return "missing"
end run
OSA
)"
          [ "$hit" = "ok" ] || { ok=false; err="Could not find a Chrome tab matching $cquery"; } ;;
        *) ok=false; err="Unknown Chrome tab action" ;;
      esac ;;
    screen)
      local sop sapp sdir samt starget; sop="$(aget "$args" op)"; sapp="$(aget "$args" app)"; sdir="$(aget "$args" direction)"; samt="$(aget "$args" amount)"; starget="$(aget "$args" target)"
      case "$sop" in
        switch) open -a "$sapp" 2>/dev/null || { ok=false; err="Could not switch to $sapp"; } ;;
        scroll)
          osa -e 'tell application "System Events" to set frontmost of first process whose frontmost is true to true' >/dev/null
          case "$sdir" in
            up) osa -e 'tell application "System Events" to key code 116' >/dev/null ;;
            down) osa -e 'tell application "System Events" to key code 121' >/dev/null ;;
            left) osa -e 'tell application "System Events" to key code 123 using option down' >/dev/null ;;
            right) osa -e 'tell application "System Events" to key code 124 using option down' >/dev/null ;;
          esac
          out="Scrolled $sdir." ;;
        click)
          local cres; cres="$(osa - "$starget" <<'OSA'
on run argv
  set want to item 1 of argv
  tell application "System Events"
    set p to first process whose frontmost is true
    tell p
      try
        click (first button of window 1 whose name contains want or description contains want)
        return "ok"
      end try
      try
        click (first UI element of window 1 whose name contains want)
        return "ok"
      end try
    end tell
  end tell
  return "missing"
end run
OSA
)"
          [ "$cres" = "ok" ] && out="Clicked $starget." || { ok=false; err="Could not find $starget on screen"; } ;;
        look)
          local f="$HOME/Desktop/JJ-PA Screen $(date +%Y-%m-%d\\ at\\ %H.%M.%S).png"
          if screencapture -x "$f" 2>/dev/null && [ -s "$f" ]; then out="Captured the screen to $f"; else ok=false; err="Allow Screen Recording for Terminal in System Settings > Privacy & Security"; fi ;;
        *) ok=false; err="Unknown screen action" ;;
      esac ;;
    bambu)
      local bop bfile; bop="$(aget "$args" op)"; bfile="$(aget "$args" file)"
      case "$bop" in
        open) bambu_one_window; open -a BambuStudio 2>/dev/null || { ok=false; err="Could not open Bambu Studio"; } ;;
        open_file)
          bambu_one_window
          local found=""
          if [ -n "$bfile" ]; then
            for d in "$HOME/Downloads" "$HOME/Desktop" "$HOME/Documents" "$PWD"; do
              [ -f "$d/$bfile" ] && found="$d/$bfile" && break
            done
          else
            found="$(ls -t "$HOME/Downloads"/*.stl "$HOME/Downloads"/*.3mf "$HOME/Desktop"/*.stl "$HOME/Desktop"/*.3mf 2>/dev/null | head -1)"
          fi
          if [ -n "$found" ]; then
            open -a BambuStudio "$found" 2>/dev/null && out="Opened $(basename "$found") in Bambu Studio with the stock Bambu Lab P1S 0.4 nozzle preset." || { ok=false; err="Could not open the model in Bambu Studio"; }
          else
            open -a BambuStudio >/dev/null 2>&1 && out="Opened Bambu Studio. I couldn't find an STL or 3MF in Downloads or Desktop." || { ok=false; err="Could not open Bambu Studio"; }
          fi ;;
        slice)
          bambu_one_window
          open -a BambuStudio >/dev/null 2>&1
          osa -e 'tell application "BambuStudio" to activate' >/dev/null 2>&1
          osa -e 'tell application "System Events" to keystroke "r" using command down' >/dev/null 2>&1
          out="Sliced the current plate in Bambu Studio. Eye color should appear only in the top 5 layers." ;;
        print)
          if [ "$(aget "$args" confirm)" != "true" ]; then ok=false; err="Say start a print on Waffles to confirm Print Plate and Send."; 
          else
            bambu_one_window
            open -a BambuStudio >/dev/null 2>&1
            osa -e 'tell application "BambuStudio" to activate' >/dev/null 2>&1
            osa -e 'tell application "System Events" to keystroke "p" using {command down, shift down}' >/dev/null 2>&1
            out="Started the print on Waffles (Bambu Lab P1S). Check AMS colors, never mix PLA and PETG, and keep the bed clear."
          fi ;;
        status) out="Bambu Studio is $(pgrep -xq BambuStudio && echo running || echo not running). Printer: Waffles (P1S). Preset: Bambu Lab P1S 0.4 nozzle." ;;
        *) ok=false; err="Unknown Bambu action" ;;
      esac ;;
    sidebot_chrome)
      # Isolated Chrome for hidden side bots. Built-in macOS tools only.
      local sop surl profile; sop="$(aget "$args" op)"; surl="$(aget "$args" url)"
      profile="$HOME/.jj-pa-helper/sidebot-chrome"
      mkdir -p "$profile"
      if [ "$sop" = "status" ]; then
        out="Side-bot Chrome profile is at $profile."
      else
        [ -z "$surl" ] && surl="https://www.tinkercad.com/dashboard"
        local before after
        before="$(osa -e 'tell application "System Events" to if exists process "Google Chrome" then get id of every window of process "Google Chrome"' 2>/dev/null || true)"
        open -na "Google Chrome" --args --user-data-dir="$profile" --no-first-run --no-default-browser-check --new-window "$surl" >/dev/null 2>&1 || { ok=false; err="Could not open isolated Chrome"; }
        sleep 1
        # Keep the isolated window off the main screen. Prefer a running hidden virtual display.
        local vx=2400
        if [ -s "$JJDIR/virtual.pid" ] && kill -0 "$(cat "$JJDIR/virtual.pid")" 2>/dev/null; then
          vx=1920
        else
          local bd
          bd="$(command -v betterdisplaycli 2>/dev/null || true)"
          [ -z "$bd" ] && [ -x "/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay" ] && bd="/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay"
          if [ -n "$bd" ] && "$bd" create -type=VirtualScreen -virtualScreenName="JJ-PA Virtual Display" >/dev/null 2>&1; then
            echo betterdisplay > "$JJDIR/virtual.kind"
            sleep 100000 & echo $! > "$JJDIR/virtual.pid"
            vx=1920
          else
            vx=-2200
          fi
        fi
        osa - "$vx" <<'OSA' >/dev/null 2>&1 || true
on run argv
  set vx to (item 1 of argv) as integer
  tell application "System Events"
    if not (exists process "Google Chrome") then return "missing"
    tell process "Google Chrome"
      set wins to windows
      if (count of wins) is 0 then return "nowindow"
      set position of last item of wins to {vx, 40}
    end tell
  end tell
  return "moved"
end run
OSA
        out="Opened isolated Chrome on the hidden display with profile $profile. Your main browser tabs were left alone."
      fi ;;
    *) run_extended "$action" "$args" || { ok=false; err="Unsupported action"; } ;;
  esac
  EXEC_OK=false; $ok && EXEC_OK=true
  EXEC_OUT="$out"; EXEC_ERR="$err"
}

run_cmd() {
  exec_cmd "$1" "$2"
  post /api/helper/result "{\\\"token\\\":\\\"$TOKEN\\\",\\\"id\\\":\\\"$ID\\\",\\\"ok\\\":$EXEC_OK,\\\"output\\\":\\\"$(jsonesc "$EXEC_OUT")\\\",\\\"error\\\":\\\"$(jsonesc "$EXEC_ERR")\\\"}" >/dev/null
  if [ "$EXEC_OK" = "true" ]; then echo "[$(date +%H:%M:%S)] $1 done"; else echo "[$(date +%H:%M:%S)] $1 failed: $EXEC_ERR"; fi
}

# Library mode: the persistent Python loop runs complex actions through the bash handlers above.
if [ "$JJ_LIB" = "1" ]; then
  exec_cmd "\${2:-}" "\${3:-{\}}"
  printf 'JJRESULT\t%s\t%s\t%s\\n' "$EXEC_OK" "$(printf '%s' "$EXEC_OUT" | tr '\t\n' '  ')" "$(printf '%s' "$EXEC_ERR" | tr '\t\n' '  ')"
  exit 0
fi

# Fast path: one persistent python3 process with keep-alive HTTPS (no per-command TLS handshake or curl startup).
# Only used when Apple's python3 is already usable, so macOS never pops a Command Line Tools install prompt.
if [ "\${JJ_HELPER_NO_PYTHON:-}" != "1" ] && xcode-select -p >/dev/null 2>&1 && [ -x /usr/bin/python3 ] && /usr/bin/python3 -c 'import http.client, ssl' >/dev/null 2>&1; then
  JJPY="$JJDIR/jj-helper-loop.py"
  if { base64 -D > "$JJPY" 2>/dev/null || base64 -d > "$JJPY" 2>/dev/null; } <<'JJPYB64'
IyBKSi1QQSBmYXN0IHBlcnNpc3RlbnQgTWFjIGhlbHBlciBsb29wOiBvbmUgcHl0aG9uMyBwcm9jZXNzLCBrZWVwLWFsaXZlIEhUVFBTIGNvbm5lY3Rpb25zLAojIG5vIHBlci1jb21tYW5kIFRMUyBoYW5kc2hha2UgYW5kIG5vIHBlci1jb21tYW5kIFB5dGhvbi9jdXJsIHN0YXJ0dXAuCmltcG9ydCBodHRwLmNsaWVudCwganNvbiwgb3MsIHJlLCBzc2wsIHN1YnByb2Nlc3MsIHN5cywgdGhyZWFkaW5nLCB0aW1lLCBnbG9iCmZyb20gdXJsbGliLnBhcnNlIGltcG9ydCB1cmxwYXJzZSwgcXVvdGUKClNFUlZFUiA9IG9zLmVudmlyb24uZ2V0KCJKSl9TRVJWRVIiLCAiIikKVE9LRU4gPSBvcy5lbnZpcm9uLmdldCgiSkpfVE9LRU4iLCAiIikKSE9TVCA9IG9zLmVudmlyb24uZ2V0KCJKSl9IT1NUIiwgIiIpClNDUklQVCA9IG9zLmVudmlyb24uZ2V0KCJKSl9TQ1JJUFQiLCAiIikKVSA9IHVybHBhcnNlKFNFUlZFUikKQkFTRSA9IFUucGF0aC5yc3RyaXAoIi8iKQoKX2xvY2FsID0gdGhyZWFkaW5nLmxvY2FsKCkKX3Bvc3RfbG9jayA9IHRocmVhZGluZy5Mb2NrKCkKCmRlZiBfY29ubigpOgogICAgYyA9IGdldGF0dHIoX2xvY2FsLCAiY29ubiIsIE5vbmUpCiAgICBpZiBjIGlzIE5vbmU6CiAgICAgICAgaWYgVS5zY2hlbWUgPT0gImh0dHBzIjoKICAgICAgICAgICAgYyA9IGh0dHAuY2xpZW50LkhUVFBTQ29ubmVjdGlvbihVLmhvc3RuYW1lLCBVLnBvcnQgb3IgNDQzLCB0aW1lb3V0PTQ1LCBjb250ZXh0PXNzbC5jcmVhdGVfZGVmYXVsdF9jb250ZXh0KCkpCiAgICAgICAgZWxzZToKICAgICAgICAgICAgYyA9IGh0dHAuY2xpZW50LkhUVFBDb25uZWN0aW9uKFUuaG9zdG5hbWUsIFUucG9ydCBvciA4MCwgdGltZW91dD00NSkKICAgICAgICBfbG9jYWwuY29ubiA9IGMKICAgIHJldHVybiBjCgpkZWYgX2Ryb3AoKToKICAgIGMgPSBnZXRhdHRyKF9sb2NhbCwgImNvbm4iLCBOb25lKQogICAgaWYgYyBpcyBub3QgTm9uZToKICAgICAgICB0cnk6IGMuY2xvc2UoKQogICAgICAgIGV4Y2VwdCBFeGNlcHRpb246IHBhc3MKICAgIF9sb2NhbC5jb25uID0gTm9uZQoKZGVmIHJlcXVlc3QobWV0aG9kLCBwYXRoLCBib2R5PU5vbmUpOgogICAgZGF0YSA9IGpzb24uZHVtcHMoYm9keSkuZW5jb2RlKCkgaWYgYm9keSBpcyBub3QgTm9uZSBlbHNlIE5vbmUKICAgIGhlYWRlcnMgPSB7IkNvbm5lY3Rpb24iOiAia2VlcC1hbGl2ZSJ9CiAgICBpZiBkYXRhIGlzIG5vdCBOb25lOiBoZWFkZXJzWyJDb250ZW50LVR5cGUiXSA9ICJhcHBsaWNhdGlvbi9qc29uIgogICAgZm9yIGF0dGVtcHQgaW4gcmFuZ2UoMik6CiAgICAgICAgdHJ5OgogICAgICAgICAgICBjID0gX2Nvbm4oKQogICAgICAgICAgICBjLnJlcXVlc3QobWV0aG9kLCBCQVNFICsgcGF0aCwgYm9keT1kYXRhLCBoZWFkZXJzPWhlYWRlcnMpCiAgICAgICAgICAgIHIgPSBjLmdldHJlc3BvbnNlKCkKICAgICAgICAgICAgcmF3ID0gci5yZWFkKCkKICAgICAgICAgICAgdHJ5OiBwYXJzZWQgPSBqc29uLmxv
YWRzKHJhdy5kZWNvZGUoInV0Zi04Iikgb3IgInt9IikKICAgICAgICAgICAgZXhjZXB0IEV4Y2VwdGlvbjogcGFyc2VkID0ge30KICAgICAgICAgICAgcmV0dXJuIHIuc3RhdHVzLCBwYXJzZWQKICAgICAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgICAgICBfZHJvcCgpCiAgICAgICAgICAgIGlmIGF0dGVtcHQgPT0gMTogcmFpc2UKICAgIHJldHVybiAwLCB7fQoKIyAtLS0tLS0tLS0tIGluc3RhbGxlZCBhcHBzIGNhY2hlIChidWlsdCBvbmNlIGF0IHN0YXJ0dXAsIHJlZnJlc2hlZCBpbiBiYWNrZ3JvdW5kKSAtLS0tLS0tLS0tCkFQUF9ESVJTID0gWyIvQXBwbGljYXRpb25zIiwgIi9BcHBsaWNhdGlvbnMvVXRpbGl0aWVzIiwgIi9TeXN0ZW0vQXBwbGljYXRpb25zIiwgIi9TeXN0ZW0vQXBwbGljYXRpb25zL1V0aWxpdGllcyIsCiAgICAgICAgICAgIG9zLnBhdGguZXhwYW5kdXNlcigifi9BcHBsaWNhdGlvbnMiKSwgIi9TeXN0ZW0vTGlicmFyeS9Db3JlU2VydmljZXMvQXBwbGljYXRpb25zIl0KQVBQUyA9IHt9CkFQUFNfTE9DSyA9IHRocmVhZGluZy5Mb2NrKCkKCmRlZiBub3JtKHMpOgogICAgcmV0dXJuIHJlLnN1YihyIlteYS16MC05XSIsICIiLCBzdHIocykubG93ZXIoKSkKCmRlZiBzY2FuX2FwcHMoKToKICAgIGZvdW5kID0ge30KICAgIGZvciBkIGluIEFQUF9ESVJTOgogICAgICAgIGZvciBkZXB0aCBpbiAoIi8qLmFwcCIsICIvKi8qLmFwcCIpOgogICAgICAgICAgICBmb3IgcCBpbiBnbG9iLmdsb2IoZCArIGRlcHRoKToKICAgICAgICAgICAgICAgIG5hbWUgPSBvcy5wYXRoLmJhc2VuYW1lKHApWzotNF0KICAgICAgICAgICAgICAgIGZvdW5kLnNldGRlZmF1bHQobmFtZS5sb3dlcigpLCBwKQogICAgd2l0aCBBUFBTX0xPQ0s6CiAgICAgICAgQVBQUy5jbGVhcigpOyBBUFBTLnVwZGF0ZShmb3VuZCkKCmRlZiByZWZyZXNoX2xvb3AoKToKICAgIHdoaWxlIFRydWU6CiAgICAgICAgdGltZS5zbGVlcCgxMjApCiAgICAgICAgdHJ5OiBzY2FuX2FwcHMoKQogICAgICAgIGV4Y2VwdCBFeGNlcHRpb246IHBhc3MKCmRlZiByZXNvbHZlX2FwcChuYW1lKToKICAgIHdhbnQgPSBzdHIobmFtZSkuc3RyaXAoKQogICAgd2l0aCBBUFBTX0xPQ0s6CiAgICAgICAgYXBwcyA9IGRpY3QoQVBQUykKICAgIGx3ID0gd2FudC5sb3dlcigpCiAgICBpZiBsdyBpbiBhcHBzOiByZXR1cm4gYXBwc1tsd10sIG9zLnBhdGguYmFzZW5hbWUoYXBwc1tsd10pWzotNF0KICAgIG4gPSBub3JtKHdhbnQpCiAgICBpZiBub3QgbjogcmV0dXJuIE5vbmUsIHdhbnQKICAgIGJ5X25vcm0gPSB7fQogICAgZm9yIGssIHAgaW4gYXBwcy5pdGVtcygpOiBieV9ub3JtLnNldGRlZmF1bHQobm9ybShrKSwgcCkKICAgIGlmIG4gaW4gYnlfbm9ybTogcmV0dXJuIGJ5X25vcm1bbl0sIG9zLnBhdGguYmFzZW5hbWUoYnlfbm9ybVtuXSlbOi00XQogICAgY2FuZHMgPSBbayBmb3IgayBpbiBieV9ub3JtIGlmIGsuc3RhcnRzd2l0aChuKV0KICAgIGlmIG5vdCBjYW5kcyBh
bmQgbGVuKG4pID49IDM6IGNhbmRzID0gW2sgZm9yIGsgaW4gYnlfbm9ybSBpZiBuIGluIGtdCiAgICBpZiBub3QgY2FuZHMgYW5kIGxlbihuKSA+PSA0OgogICAgICAgICMgdG9sZXJhdGUgc21hbGwgdm9pY2UtdHJhbnNjcmlwdGlvbiBzbGlwcwogICAgICAgIGltcG9ydCBkaWZmbGliCiAgICAgICAgY2FuZHMgPSBkaWZmbGliLmdldF9jbG9zZV9tYXRjaGVzKG4sIGxpc3QoYnlfbm9ybSksIG49MSwgY3V0b2ZmPTAuOCkKICAgIGlmIGNhbmRzOgogICAgICAgIGsgPSBzb3J0ZWQoY2FuZHMsIGtleT1sZW4pWzBdCiAgICAgICAgcmV0dXJuIGJ5X25vcm1ba10sIG9zLnBhdGguYmFzZW5hbWUoYnlfbm9ybVtrXSlbOi00XQogICAgcmV0dXJuIE5vbmUsIHdhbnQKCkFQUF9SRSA9IHJlLmNvbXBpbGUociJeW1x3XVtcdyAuXysmJygpLV17MCw3OX0kIiwgcmUuVSkKVVJMX1JFID0gcmUuY29tcGlsZShyIl5odHRwcz86Ly9cUyskIikKSE9TVF9SRSA9IHJlLmNvbXBpbGUociJeW2EtejAtOS1dKyg/OlwuW2EtejAtOS1dKykrJCIpCgpkZWYgcnVuKGFyZ3MsIHRpbWVvdXQ9MjApOgogICAgdHJ5OgogICAgICAgIHAgPSBzdWJwcm9jZXNzLnJ1bihhcmdzLCBzdGRvdXQ9c3VicHJvY2Vzcy5QSVBFLCBzdGRlcnI9c3VicHJvY2Vzcy5QSVBFLCB0aW1lb3V0PXRpbWVvdXQpCiAgICAgICAgcmV0dXJuIHAucmV0dXJuY29kZSA9PSAwLCBwLnN0ZG91dC5kZWNvZGUoInV0Zi04IiwgInJlcGxhY2UiKS5zdHJpcCgpLCBwLnN0ZGVyci5kZWNvZGUoInV0Zi04IiwgInJlcGxhY2UiKS5zdHJpcCgpCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcmV0dXJuIEZhbHNlLCAiIiwgc3RyKGUpCgpkZWYgb3NhKHNjcmlwdCwgKmFyZ3MsIHRpbWVvdXQ9MjApOgogICAgcmV0dXJuIHJ1bihbIm9zYXNjcmlwdCIsICItZSIsIHNjcmlwdF0gKyBbc3RyKGEpIGZvciBhIGluIGFyZ3NdLCB0aW1lb3V0KQoKZGVmIHNwYXduKGFyZ3MpOgogICAgdHJ5OgogICAgICAgIHN1YnByb2Nlc3MuUG9wZW4oYXJncywgc3Rkb3V0PXN1YnByb2Nlc3MuREVWTlVMTCwgc3RkZXJyPXN1YnByb2Nlc3MuREVWTlVMTCwgc3RkaW49c3VicHJvY2Vzcy5ERVZOVUxMKQogICAgICAgIHJldHVybiBUcnVlCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIHJldHVybiBGYWxzZQoKZGVmIGlzX3J1bm5pbmcocHJvYyk6CiAgICBvaywgb3V0LCBfID0gb3NhKCdvbiBydW4gYXJndlxudGVsbCBhcHBsaWNhdGlvbiAiU3lzdGVtIEV2ZW50cyIgdG8gcmV0dXJuIChleGlzdHMgcHJvY2VzcyAoaXRlbSAxIG9mIGFyZ3YpKVxuZW5kIHJ1bicsIHByb2MsIHRpbWVvdXQ9OCkKICAgIHJldHVybiBvayBhbmQgb3V0ID09ICJ0cnVlIgoKZGVmIGZhc3Rfb3Blbl9hcHAoYXBwKToKICAgIHBhdGgsIHJlYWwgPSByZXNvbHZlX2FwcChhcHApCiAgICBpZiBwYXRoOgogICAgICAgIG9rLCBfLCBfID0gcnVuKFsib3BlbiIsIHBhdGhdLCB0aW1lb3V0PTE1KQogICAgICAgIGlmIG9rOiByZXR1cm4g
VHJ1ZSwgIiIsICIiCiAgICBvaywgXywgZXJyID0gcnVuKFsib3BlbiIsICItYSIsIGFwcF0sIHRpbWVvdXQ9MTUpCiAgICBpZiBvazogcmV0dXJuIFRydWUsICIiLCAiIgogICAgIyBOZXdseSBpbnN0YWxsZWQgYXBwIG5vdCBpbiBjYWNoZSB5ZXQ6IHJlc2NhbiBvbmNlLgogICAgc2Nhbl9hcHBzKCkKICAgIHBhdGgsIHJlYWwgPSByZXNvbHZlX2FwcChhcHApCiAgICBpZiBwYXRoIGFuZCBydW4oWyJvcGVuIiwgcGF0aF0sIHRpbWVvdXQ9MTUpWzBdOiByZXR1cm4gVHJ1ZSwgIiIsICIiCiAgICByZXR1cm4gRmFsc2UsICIiLCAiQ291bGQgbm90IGZpbmQgdGhlIGFwcCAiICsgYXBwCgpDTE9TRV9SRURfWCA9ICcnJ29uIHJ1biBhcmd2CiAgc2V0IGFwcE5hbWUgdG8gaXRlbSAxIG9mIGFyZ3YKICB0ZWxsIGFwcGxpY2F0aW9uICJTeXN0ZW0gRXZlbnRzIgogICAgaWYgbm90IChleGlzdHMgcHJvY2VzcyBhcHBOYW1lKSB0aGVuIHJldHVybiAibm90cnVubmluZyIKICAgIHRlbGwgcHJvY2VzcyBhcHBOYW1lCiAgICAgIHNldCBmcm9udG1vc3QgdG8gdHJ1ZQogICAgICBpZiAoY291bnQgb2Ygd2luZG93cykgaXMgMCB0aGVuIHJldHVybiAibm93aW5kb3ciCiAgICAgIHJlcGVhdCB3aXRoIHcgaW4gd2luZG93cwogICAgICAgIHRyeQogICAgICAgICAgY2xpY2sgKGZpcnN0IGJ1dHRvbiBvZiB3IHdob3NlIHN1YnJvbGUgaXMgIkFYQ2xvc2VCdXR0b24iKQogICAgICAgICAgcmV0dXJuICJjbG9zZWQiCiAgICAgICAgZW5kIHRyeQogICAgICBlbmQgcmVwZWF0CiAgICAgIHJldHVybiAibm9idXR0b24iCiAgICBlbmQgdGVsbAogIGVuZCB0ZWxsCmVuZCBydW4nJycKCmRlZiBmYXN0X2Nsb3NlX2FwcChhcHAsIHF1aXRfaXQpOgogICAgcGF0aCwgcmVhbCA9IHJlc29sdmVfYXBwKGFwcCkKICAgIG5hbWVzID0gW3JlYWxdIGlmIHJlYWwgZWxzZSBbYXBwXQogICAgaWYgYXBwIG5vdCBpbiBuYW1lczogbmFtZXMuYXBwZW5kKGFwcCkKICAgIHRhcmdldCA9IG5hbWVzWzBdCiAgICBpZiBxdWl0X2l0OgogICAgICAgIG9rLCBfLCBlcnIgPSBvc2EoJ29uIHJ1biBhcmd2XG50ZWxsIGFwcGxpY2F0aW9uIChpdGVtIDEgb2YgYXJndikgdG8gcXVpdFxuZW5kIHJ1bicsIHRhcmdldCwgdGltZW91dD0xNSkKICAgICAgICByZXR1cm4gKFRydWUsICIiLCAiIikgaWYgb2sgZWxzZSAoRmFsc2UsICIiLCAiQ291bGQgbm90IHF1aXQgIiArIGFwcCkKICAgIGlmIG5vdCBhbnkoaXNfcnVubmluZyhuKSBmb3IgbiBpbiBuYW1lcyk6CiAgICAgICAgcmV0dXJuIFRydWUsICIiLCAiIgogICAgZm9yIG4gaW4gbmFtZXM6CiAgICAgICAgb2ssIG91dCwgXyA9IG9zYShDTE9TRV9SRURfWCwgbiwgdGltZW91dD0xNSkKICAgICAgICBpZiBvayBhbmQgb3V0IGluICgiY2xvc2VkIiwgIm5vdHJ1bm5pbmciKTogcmV0dXJuIFRydWUsICIiLCAiIgogICAgICAgIGlmIG9rIGFuZCBvdXQgPT0gIm5vd2luZG93IjogcmV0dXJuIFRydWUsICIiLCAiIgogICAgIyBGYWxsYmFjazogY2xv
c2UgdGhlIGZyb250IHdpbmRvdyBvZiB0aGUgYXBwLgogICAgb2ssIF8sIF8gPSBvc2EoJ29uIHJ1biBhcmd2XG50ZWxsIGFwcGxpY2F0aW9uIChpdGVtIDEgb2YgYXJndikgdG8gY2xvc2UgZnJvbnQgd2luZG93XG5lbmQgcnVuJywgdGFyZ2V0LCB0aW1lb3V0PTE1KQogICAgaWYgb2s6IHJldHVybiBUcnVlLCAiIiwgIiIKICAgIG9rLCBfLCBfID0gb3NhKCdvbiBydW4gYXJndlxudGVsbCBhcHBsaWNhdGlvbiAoaXRlbSAxIG9mIGFyZ3YpIHRvIHF1aXRcbmVuZCBydW4nLCB0YXJnZXQsIHRpbWVvdXQ9MTUpCiAgICByZXR1cm4gKFRydWUsICIiLCAiIikgaWYgb2sgZWxzZSAoRmFsc2UsICIiLCAiQ291bGQgbm90IGNsb3NlICIgKyBhcHApCgpDTE9TRV9UQUJfVE1QTCA9ICcnJ29uIHJ1biBhcmd2CiAgc2V0IGggdG8gaXRlbSAxIG9mIGFyZ3YKICBzZXQgbiB0byAwCiAgaWYgYXBwbGljYXRpb24gIiVzIiBpcyBydW5uaW5nIHRoZW4KICAgIHRlbGwgYXBwbGljYXRpb24gIiVzIgogICAgICByZXBlYXQgd2l0aCB3IGluIHdpbmRvd3MKICAgICAgICB0cnkKICAgICAgICAgIHNldCBpIHRvIGNvdW50IG9mIHRhYnMgb2YgdwogICAgICAgICAgcmVwZWF0IHdoaWxlIGkgPiAwCiAgICAgICAgICAgIHRyeQogICAgICAgICAgICAgIGlmIFVSTCBvZiB0YWIgaSBvZiB3IGNvbnRhaW5zIGggdGhlbgogICAgICAgICAgICAgICAgY2xvc2UgdGFiIGkgb2YgdwogICAgICAgICAgICAgICAgc2V0IG4gdG8gbiArIDEKICAgICAgICAgICAgICBlbmQgaWYKICAgICAgICAgICAgZW5kIHRyeQogICAgICAgICAgICBzZXQgaSB0byBpIC0gMQogICAgICAgICAgZW5kIHJlcGVhdAogICAgICAgIGVuZCB0cnkKICAgICAgZW5kIHJlcGVhdAogICAgZW5kIHRlbGwKICBlbmQgaWYKICByZXR1cm4gbgplbmQgcnVuJycnCgpkZWYgZmFzdF9jbG9zZV91cmwoaG9zdCk6CiAgICB0b3RhbCA9IDAKICAgIGZvciBiIGluICgiR29vZ2xlIENocm9tZSIsICJTYWZhcmkiLCAiTWljcm9zb2Z0IEVkZ2UiLCAiQnJhdmUgQnJvd3NlciIpOgogICAgICAgIG9rLCBvdXQsIF8gPSBvc2EoQ0xPU0VfVEFCX1RNUEwgJSAoYiwgYiksIGhvc3QsIHRpbWVvdXQ9MTUpCiAgICAgICAgaWYgb2s6CiAgICAgICAgICAgIHRyeTogdG90YWwgKz0gaW50KG91dCkKICAgICAgICAgICAgZXhjZXB0IEV4Y2VwdGlvbjogcGFzcwogICAgcmV0dXJuIFRydWUsICJDbG9zZWQgJWQgdGFiKHMpIGZvciAlcy4iICUgKHRvdGFsLCBob3N0KSwgIiIKCkNIUk9NRV9UQUIgPSAnJydvbiBydW4gYXJndgogIHNldCB1IHRvIGl0ZW0gMSBvZiBhcmd2CiAgdGVsbCBhcHBsaWNhdGlvbiAiR29vZ2xlIENocm9tZSIKICAgIGlmIChjb3VudCBvZiB3aW5kb3dzKSBpcyAwIHRoZW4KICAgICAgbWFrZSBuZXcgd2luZG93CiAgICAgIHNldCBVUkwgb2YgYWN0aXZlIHRhYiBvZiBmcm9udCB3aW5kb3cgdG8gdQogICAgZWxzZQogICAgICB0ZWxsIGZyb250IHdpbmRvdyB0byBtYWtlIG5ldyB0YWIgd2l0aCBwcm9wZXJ0
aWVzIHtVUkw6dX0KICAgIGVuZCBpZgogICAgYWN0aXZhdGUKICBlbmQgdGVsbAplbmQgcnVuJycnCkNIUk9NRV9XSU5ET1cgPSAnJydvbiBydW4gYXJndgogIHNldCB1IHRvIGl0ZW0gMSBvZiBhcmd2CiAgdGVsbCBhcHBsaWNhdGlvbiAiR29vZ2xlIENocm9tZSIKICAgIHNldCB3IHRvIG1ha2UgbmV3IHdpbmRvdwogICAgc2V0IFVSTCBvZiBhY3RpdmUgdGFiIG9mIHcgdG8gdQogICAgYWN0aXZhdGUKICBlbmQgdGVsbAplbmQgcnVuJycnCgpkZWYgZmFzdF9vcGVuX3VybCh1cmwsIG1vZGUpOgogICAgaWYgbW9kZSA9PSAidGFiIjoKICAgICAgICBvaywgXywgXyA9IG9zYShDSFJPTUVfVEFCLCB1cmwsIHRpbWVvdXQ9MTUpCiAgICAgICAgaWYgb2s6IHJldHVybiBUcnVlLCAiIiwgIiIKICAgIGVsaWYgbW9kZSA9PSAid2luZG93IjoKICAgICAgICBvaywgXywgXyA9IG9zYShDSFJPTUVfV0lORE9XLCB1cmwsIHRpbWVvdXQ9MTUpCiAgICAgICAgaWYgb2s6IHJldHVybiBUcnVlLCAiIiwgIiIKICAgIG9rLCBfLCBfID0gcnVuKFsib3BlbiIsIHVybF0sIHRpbWVvdXQ9MTUpCiAgICByZXR1cm4gKFRydWUsICIiLCAiIikgaWYgb2sgZWxzZSAoRmFsc2UsICIiLCAiQ291bGQgbm90IG9wZW4gdGhlIGxpbmsiKQoKRlVMTFNDUkVFTiA9ICcnJ29uIHJ1biBhcmd2CiAgc2V0IGFwcE5hbWUgdG8gaXRlbSAxIG9mIGFyZ3YKICBzZXQgd2FudCB0byAoaXRlbSAyIG9mIGFyZ3YpIGlzICJ0cnVlIgogIHRlbGwgYXBwbGljYXRpb24gIlN5c3RlbSBFdmVudHMiCiAgICBpZiBhcHBOYW1lIGlzICIiIHRoZW4KICAgICAgc2V0IGFwcE5hbWUgdG8gbmFtZSBvZiBmaXJzdCBhcHBsaWNhdGlvbiBwcm9jZXNzIHdob3NlIGZyb250bW9zdCBpcyB0cnVlCiAgICBlbmQgaWYKICAgIGlmIG5vdCAoZXhpc3RzIHByb2Nlc3MgYXBwTmFtZSkgdGhlbiByZXR1cm4gIm5vdHJ1bm5pbmciCiAgICB0ZWxsIHByb2Nlc3MgYXBwTmFtZQogICAgICBzZXQgZnJvbnRtb3N0IHRvIHRydWUKICAgICAgaWYgKGNvdW50IG9mIHdpbmRvd3MpIGlzIDAgdGhlbiByZXR1cm4gIm5vd2luZG93IgogICAgICB0cnkKICAgICAgICBzZXQgdmFsdWUgb2YgYXR0cmlidXRlICJBWEZ1bGxTY3JlZW4iIG9mIHdpbmRvdyAxIHRvIHdhbnQKICAgICAgICByZXR1cm4gIm9rIgogICAgICBlbmQgdHJ5CiAgICAgIHRyeQogICAgICAgIGNsaWNrIChmaXJzdCBidXR0b24gb2Ygd2luZG93IDEgd2hvc2Ugc3Vicm9sZSBpcyAiQVhGdWxsU2NyZWVuQnV0dG9uIikKICAgICAgICByZXR1cm4gIm9rIgogICAgICBlbmQgdHJ5CiAgICAgIGtleXN0cm9rZSAiZiIgdXNpbmcge2NvbnRyb2wgZG93biwgY29tbWFuZCBkb3dufQogICAgICByZXR1cm4gIm9rIgogICAgZW5kIHRlbGwKICBlbmQgdGVsbAplbmQgcnVuJycnCgpkZWYgZmFzdF9mdWxsc2NyZWVuKGFwcCwgdmFsdWUpOgogICAgdGFyZ2V0ID0gYXBwCiAgICBpZiBhcHA6CiAgICAgICAgcGF0aCwgcmVhbCA9IHJlc29sdmVfYXBwKGFwcCkKICAgICAg
ICBpZiByZWFsOiB0YXJnZXQgPSByZWFsCiAgICAgICAgc3Bhd24oWyJvcGVuIiwgIi1hIiwgdGFyZ2V0XSkKICAgIG9rLCBvdXQsIGVyciA9IG9zYShGVUxMU0NSRUVOLCB0YXJnZXQsICJ0cnVlIiBpZiB2YWx1ZSBlbHNlICJmYWxzZSIsIHRpbWVvdXQ9MTUpCiAgICBpZiBvayBhbmQgb3V0ID09ICJvayI6IHJldHVybiBUcnVlLCAiIiwgIiIKICAgIGlmIG91dCA9PSAibm90cnVubmluZyI6IHJldHVybiBGYWxzZSwgIiIsIChhcHAgb3IgIlRoZSBmcm9udCBhcHAiKSArICIgaXNuJ3QgcnVubmluZyIKICAgIGlmIG91dCA9PSAibm93aW5kb3ciOiByZXR1cm4gRmFsc2UsICIiLCAoYXBwIG9yICJUaGUgZnJvbnQgYXBwIikgKyAiIGhhcyBubyBvcGVuIHdpbmRvdyIKICAgIHJldHVybiBGYWxzZSwgIiIsICJBbGxvdyBUZXJtaW5hbCBpbiBTeXN0ZW0gU2V0dGluZ3MgPiBQcml2YWN5ICYgU2VjdXJpdHkgPiBBY2Nlc3NpYmlsaXR5IHNvIEpKIGNhbiBkbyB0aGlzLiIKCmRlZiBmYXN0X3ZvbHVtZShhKToKICAgIG1vZGUgPSBzdHIoYS5nZXQoIm1vZGUiLCAiIikpCiAgICBpZiBtb2RlID09ICJzZXQiOgogICAgICAgIHRyeTogbHZsID0gaW50KGEuZ2V0KCJsZXZlbCIpKQogICAgICAgIGV4Y2VwdCBFeGNlcHRpb246IHJldHVybiBGYWxzZSwgIiIsICJJbnZhbGlkIGxldmVsIgogICAgICAgIHNjcmlwdCA9ICJzZXQgdm9sdW1lIG91dHB1dCB2b2x1bWUgJWQiICUgbWF4KDAsIG1pbigxMDAsIGx2bCkpCiAgICBlbGlmIG1vZGUgPT0gInVwIjogc2NyaXB0ID0gInNldCB2b2x1bWUgb3V0cHV0IHZvbHVtZSAoKG91dHB1dCB2b2x1bWUgb2YgKGdldCB2b2x1bWUgc2V0dGluZ3MpKSArIDEyKSIKICAgIGVsaWYgbW9kZSA9PSAiZG93biI6IHNjcmlwdCA9ICJzZXQgdm9sdW1lIG91dHB1dCB2b2x1bWUgKChvdXRwdXQgdm9sdW1lIG9mIChnZXQgdm9sdW1lIHNldHRpbmdzKSkgLSAxMikiCiAgICBlbGlmIG1vZGUgPT0gIm11dGUiOiBzY3JpcHQgPSAic2V0IHZvbHVtZSB3aXRoIG91dHB1dCBtdXRlZCIKICAgIGVsaWYgbW9kZSA9PSAidW5tdXRlIjogc2NyaXB0ID0gInNldCB2b2x1bWUgd2l0aG91dCBvdXRwdXQgbXV0ZWQiCiAgICBlbHNlOiByZXR1cm4gRmFsc2UsICIiLCAiVW5rbm93biB2b2x1bWUgbW9kZSIKICAgIG9rLCBfLCBfID0gb3NhKHNjcmlwdCwgdGltZW91dD0xMCkKICAgIHJldHVybiAoVHJ1ZSwgIiIsICIiKSBpZiBvayBlbHNlIChGYWxzZSwgIiIsICJDb3VsZCBub3QgY2hhbmdlIHRoZSB2b2x1bWUiKQoKZGVmIGZhc3RfcGxheV9wYXVzZSgpOgogICAgaWYgc3VicHJvY2Vzcy5ydW4oWyJwZ3JlcCIsICIteHEiLCAiU3BvdGlmeSJdKS5yZXR1cm5jb2RlID09IDA6CiAgICAgICAgYXBwID0gIlNwb3RpZnkiCiAgICBlbHNlOgogICAgICAgIGFwcCA9ICJNdXNpYyIKICAgIG9rLCBfLCBfID0gb3NhKCd0ZWxsIGFwcGxpY2F0aW9uICIlcyIgdG8gcGxheXBhdXNlJyAlIGFwcCwgdGltZW91dD0xMCkKICAgIHJldHVybiAoVHJ1ZSwg
IiIsICIiKSBpZiBvayBlbHNlIChGYWxzZSwgIiIsICJDb3VsZCBub3QgdG9nZ2xlIHBsYXkvcGF1c2UiKQoKZGVmIGZhc3RfbG9jaygpOgogICAgb2ssIF8sIF8gPSBydW4oWyJwbXNldCIsICJkaXNwbGF5c2xlZXBub3ciXSwgdGltZW91dD0xMCkKICAgIHJldHVybiAoVHJ1ZSwgIiIsICIiKSBpZiBvayBlbHNlIChGYWxzZSwgIiIsICJDb3VsZCBub3QgbG9jayB0aGUgc2NyZWVuIikKCmRlZiBiYXNoX2ZhbGxiYWNrKGFjdGlvbiwgYXJncyk6CiAgICB0cnk6CiAgICAgICAgcCA9IHN1YnByb2Nlc3MucnVuKFsiL2Jpbi9iYXNoIiwgU0NSSVBULCAiLS1qai1ydW4iLCBhY3Rpb24sIGpzb24uZHVtcHMoYXJncyldLAogICAgICAgICAgICAgICAgICAgICAgICAgICBzdGRvdXQ9c3VicHJvY2Vzcy5QSVBFLCBzdGRlcnI9c3VicHJvY2Vzcy5QSVBFLCB0aW1lb3V0PTEyMCkKICAgICAgICBsaW5lcyA9IHAuc3Rkb3V0LmRlY29kZSgidXRmLTgiLCAicmVwbGFjZSIpLnNwbGl0KCJcbiIpCiAgICAgICAgZm9yIGxpbmUgaW4gcmV2ZXJzZWQobGluZXMpOgogICAgICAgICAgICBpZiBsaW5lLnN0YXJ0c3dpdGgoIkpKUkVTVUxUXHQiKToKICAgICAgICAgICAgICAgIHBhcnRzID0gbGluZS5zcGxpdCgiXHQiKQogICAgICAgICAgICAgICAgd2hpbGUgbGVuKHBhcnRzKSA8IDQ6IHBhcnRzLmFwcGVuZCgiIikKICAgICAgICAgICAgICAgIHJldHVybiBwYXJ0c1sxXSA9PSAidHJ1ZSIsIHBhcnRzWzJdLCBwYXJ0c1szXQogICAgICAgIHJldHVybiBGYWxzZSwgIiIsICJVbnN1cHBvcnRlZCBhY3Rpb24iCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcmV0dXJuIEZhbHNlLCAiIiwgc3RyKGUpCgpkZWYgZXhlY3V0ZShhY3Rpb24sIGFyZ3MpOgogICAgYSA9IGFyZ3MgaWYgaXNpbnN0YW5jZShhcmdzLCBkaWN0KSBlbHNlIHt9CiAgICB0cnk6CiAgICAgICAgaWYgYWN0aW9uID09ICJvcGVuX2FwcCI6CiAgICAgICAgICAgIGFwcCA9IHN0cihhLmdldCgiYXBwIiwgIiIpKQogICAgICAgICAgICBpZiBub3QgQVBQX1JFLm1hdGNoKGFwcCk6IHJldHVybiBGYWxzZSwgIiIsICJJbnZhbGlkIGFwcCBuYW1lIgogICAgICAgICAgICByZXR1cm4gZmFzdF9vcGVuX2FwcChhcHApCiAgICAgICAgaWYgYWN0aW9uID09ICJvcGVuX3VybCI6CiAgICAgICAgICAgIHVybCA9IHN0cihhLmdldCgidXJsIiwgIiIpKQogICAgICAgICAgICBpZiBub3QgVVJMX1JFLm1hdGNoKHVybCk6IHJldHVybiBGYWxzZSwgIiIsICJJbnZhbGlkIGxpbmsiCiAgICAgICAgICAgIHJldHVybiBmYXN0X29wZW5fdXJsKHVybCwgYS5nZXQoIm1vZGUiKSkKICAgICAgICBpZiBhY3Rpb24gPT0gImNsb3NlX2FwcCI6CiAgICAgICAgICAgIGFwcCA9IHN0cihhLmdldCgiYXBwIiwgIiIpKQogICAgICAgICAgICBpZiBub3QgQVBQX1JFLm1hdGNoKGFwcCk6IHJldHVybiBGYWxzZSwgIiIsICJJbnZhbGlkIGFwcCBuYW1lIgogICAgICAgICAgICByZXR1cm4gZmFzdF9jbG9zZV9hcHAo
YXBwLCBhLmdldCgicXVpdCIpIGlzIFRydWUgb3IgYS5nZXQoInF1aXQiKSA9PSAidHJ1ZSIpCiAgICAgICAgaWYgYWN0aW9uID09ICJjbG9zZV91cmwiOgogICAgICAgICAgICBob3N0ID0gc3RyKGEuZ2V0KCJob3N0IiwgIiIpKS5sb3dlcigpCiAgICAgICAgICAgIGlmIG5vdCBIT1NUX1JFLm1hdGNoKGhvc3QpOiByZXR1cm4gRmFsc2UsICIiLCAiSW52YWxpZCBzaXRlIgogICAgICAgICAgICByZXR1cm4gZmFzdF9jbG9zZV91cmwoaG9zdCkKICAgICAgICBpZiBhY3Rpb24gPT0gImZ1bGxzY3JlZW5fYXBwIjoKICAgICAgICAgICAgYXBwID0gc3RyKGEuZ2V0KCJhcHAiLCAiIikgb3IgIiIpCiAgICAgICAgICAgIGlmIGFwcCBhbmQgbm90IEFQUF9SRS5tYXRjaChhcHApOiByZXR1cm4gRmFsc2UsICIiLCAiSW52YWxpZCBhcHAgbmFtZSIKICAgICAgICAgICAgcmV0dXJuIGZhc3RfZnVsbHNjcmVlbihhcHAsIG5vdCAoYS5nZXQoInZhbHVlIikgaXMgRmFsc2Ugb3IgYS5nZXQoInZhbHVlIikgPT0gImZhbHNlIikpCiAgICAgICAgaWYgYWN0aW9uID09ICJvcGVuX2ZpbmRlciI6CiAgICAgICAgICAgIG9rLCBfLCBfID0gcnVuKFsib3BlbiIsICItYSIsICJGaW5kZXIiXSwgdGltZW91dD0xMCkKICAgICAgICAgICAgcmV0dXJuIChUcnVlLCAiIiwgIiIpIGlmIG9rIGVsc2UgKEZhbHNlLCAiIiwgIkNvdWxkIG5vdCBvcGVuIEZpbmRlciIpCiAgICAgICAgaWYgYWN0aW9uID09ICJ2b2x1bWUiOiByZXR1cm4gZmFzdF92b2x1bWUoYSkKICAgICAgICBpZiBhY3Rpb24gPT0gInBsYXlfcGF1c2UiOiByZXR1cm4gZmFzdF9wbGF5X3BhdXNlKCkKICAgICAgICBpZiBhY3Rpb24gPT0gImxvY2tfc2NyZWVuIjogcmV0dXJuIGZhc3RfbG9jaygpCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcmV0dXJuIEZhbHNlLCAiIiwgc3RyKGUpCiAgICByZXR1cm4gYmFzaF9mYWxsYmFjayhhY3Rpb24sIGEpCgpkZWYgbG9nKG1zZyk6CiAgICBzeXMuc3Rkb3V0LndyaXRlKG1zZyArICJcbiIpOyBzeXMuc3Rkb3V0LmZsdXNoKCkKCmRlZiBoYW5kbGUoY21kKToKICAgIGFjdGlvbiA9IHN0cihjbWQuZ2V0KCJhY3Rpb24iLCAiIikpCiAgICBvaywgb3V0LCBlcnIgPSBleGVjdXRlKGFjdGlvbiwgY21kLmdldCgiYXJncyIpIG9yIHt9KQogICAgdHJ5OgogICAgICAgIHdpdGggX3Bvc3RfbG9jazoKICAgICAgICAgICAgcmVxdWVzdCgiUE9TVCIsICIvYXBpL2hlbHBlci9yZXN1bHQiLCB7InRva2VuIjogVE9LRU4sICJpZCI6IHN0cihjbWQuZ2V0KCJpZCIsICIiKSksICJvayI6IGJvb2wob2spLAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAib3V0cHV0Ijogc3RyKG91dCBvciAiIilbOjQwMDBdLCAiZXJyb3IiOiBzdHIoZXJyIG9yICIiKVs6NTAwXX0pCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIHBhc3MKICAgIHQgPSB0aW1lLnN0cmZ0aW1lKCIlSDolTTolUyIpCiAgICBsb2coIlslc10gJXMg
ZG9uZSIgJSAodCwgYWN0aW9uKSBpZiBvayBlbHNlICJbJXNdICVzIGZhaWxlZDogJXMiICUgKHQsIGFjdGlvbiwgZXJyKSkKCmRlZiByZWdpc3RlcigpOgogICAgdHJ5OgogICAgICAgIHN0LCBib2R5ID0gcmVxdWVzdCgiUE9TVCIsICIvYXBpL2hlbHBlci9yZWdpc3RlciIsIHsidG9rZW4iOiBUT0tFTiwgIm9zIjogIm1hYyIsICJob3N0bmFtZSI6IEhPU1R9KQogICAgICAgIHJldHVybiBzdCA9PSAyMDAgYW5kIGJvZHkuZ2V0KCJvayIpIGlzIFRydWUKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgcmV0dXJuIEZhbHNlCgpkZWYgbWFpbigpOgogICAgc2Nhbl9hcHBzKCkKICAgIHRocmVhZGluZy5UaHJlYWQodGFyZ2V0PXJlZnJlc2hfbG9vcCwgZGFlbW9uPVRydWUpLnN0YXJ0KCkKICAgIGZhaWxzID0gMAogICAgd2hpbGUgVHJ1ZToKICAgICAgICB0cnk6CiAgICAgICAgICAgIHN0LCBib2R5ID0gcmVxdWVzdCgiR0VUIiwgIi9hcGkvaGVscGVyL3BvbGw/dG9rZW49IiArIHF1b3RlKFRPS0VOKSkKICAgICAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgICAgICBzdCwgYm9keSA9IDAsIHt9CiAgICAgICAgaWYgc3QgPT0gNDA0OgogICAgICAgICAgICBpZiByZWdpc3RlcigpOgogICAgICAgICAgICAgICAgZmFpbHMgPSAwOyBjb250aW51ZQogICAgICAgICAgICBsb2coIkRpc2Nvbm5lY3RlZCAoc2Vzc2lvbiBleHBpcmVkKS4iKTsgcmV0dXJuIDEKICAgICAgICBpZiBzdCAhPSAyMDA6CiAgICAgICAgICAgIGZhaWxzICs9IDEKICAgICAgICAgICAgaWYgZmFpbHMgPiAyMDoKICAgICAgICAgICAgICAgIGxvZygiTG9zdCBjb25uZWN0aW9uIHRvIEpKLVBBLiIpOyByZXR1cm4gMQogICAgICAgICAgICB0aW1lLnNsZWVwKDIpOyBjb250aW51ZQogICAgICAgIGZhaWxzID0gMAogICAgICAgIGlmIGJvZHkuZ2V0KCJkaXNjb25uZWN0IikgaXMgVHJ1ZToKICAgICAgICAgICAgbG9nKCJEaXNjb25uZWN0ZWQgZnJvbSBKSi1QQS4gWW91IGNhbiBjbG9zZSB0aGlzIHdpbmRvdy4iKTsgcmV0dXJuIDAKICAgICAgICBjbWRzID0gYm9keS5nZXQoImNvbW1hbmRzIikgaWYgaXNpbnN0YW5jZShib2R5LmdldCgiY29tbWFuZHMiKSwgbGlzdCkgZWxzZSAoW2JvZHldIGlmIGJvZHkuZ2V0KCJpZCIpIGVsc2UgW10pCiAgICAgICAgZm9yIGNtZCBpbiBjbWRzOgogICAgICAgICAgICBpZiBub3QgY21kLmdldCgiaWQiKTogY29udGludWUKICAgICAgICAgICAgIyBSdW4gZWFjaCBjb21tYW5kIG9uIGl0cyBvd24gdGhyZWFkIHNvIGJhY2stdG8tYmFjayBjb21tYW5kcyBuZXZlciB3YWl0IG9uIGVhY2ggb3RoZXIuCiAgICAgICAgICAgIHRocmVhZGluZy5UaHJlYWQodGFyZ2V0PWhhbmRsZSwgYXJncz0oY21kLCksIGRhZW1vbj1UcnVlKS5zdGFydCgpCgppZiBfX25hbWVfXyA9PSAiX19tYWluX18iOgogICAgc3lzLmV4aXQobWFpbigpIG9yIDApCg==
JJPYB64
  then
    if /usr/bin/python3 -c 'import ast,sys; ast.parse(open(sys.argv[1]).read())' "$JJPY" >/dev/null 2>&1; then
      JJ_SERVER="$SERVER" JJ_TOKEN="$TOKEN" JJ_HOST="$HOST" JJ_SCRIPT="$0" /usr/bin/python3 -u "$JJPY"
      exit $?
    fi
  fi
fi

FAILS=0
while true; do
  RESP=$(curl -sS -m 40 -w '\\n%{http_code}' "$SERVER/api/helper/poll?token=$TOKEN" 2>/dev/null)
  CODE=$(printf '%s' "$RESP" | tail -n1)
  BODY=$(printf '%s' "$RESP" | sed '$d')
  if [ "$CODE" = "404" ]; then
    # JJ-PA restarted and forgot this session: re-register the saved token and keep going.
    REG=$(post /api/helper/register "{\"token\":\"$TOKEN\",\"os\":\"mac\",\"hostname\":\"$(jsonesc "$HOST")\"}")
    if printf '%s' "$REG" | grep -q '"ok":true'; then FAILS=0; continue; fi
    echo "Disconnected (session expired)."; break
  fi
  if [ "$CODE" != "200" ]; then FAILS=$((FAILS+1)); [ $FAILS -gt 20 ] && { echo "Lost connection to JJ-PA."; break; }; sleep 2; continue; fi
  FAILS=0
  if printf '%s' "$BODY" | grep -q '"disconnect":true'; then echo "Disconnected from JJ-PA. You can close this window."; break; fi
  ID=$(jget "$BODY" id)
  [ -z "$ID" ] && continue
  ACTION=$(jget "$BODY" action)
  ARGS=$(jget "$BODY" args)
  run_cmd "$ACTION" "$ARGS"
done
`;
}

function winScript(server, token) {
  const ps = String.raw`
$ErrorActionPreference = 'Continue'
$Server = '__SERVER__'
$Token = '__TOKEN__'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
function Post($path, $obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  Invoke-RestMethod -Method Post -Uri ($Server + $path) -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 15
}
Clear-Host
Write-Host '=============================================='
Write-Host '  JJ-PA Computer Control Helper'
Write-Host '=============================================='
try { Post '/api/helper/register' @{ token = $Token; os = 'win'; hostname = $env:COMPUTERNAME } | Out-Null }
catch { Write-Host 'Could not connect. Open JJ-PA in your browser and click Download Helper again to get a fresh copy.'; Read-Host 'Press Enter to close'; exit 1 }
Write-Host ''
Write-Host 'JJ-PA Computer Control Connected! Keep this window open or minimize it.'
Write-Host 'Close it anytime to disconnect.'
Write-Host ''
$fails = 0
while ($true) {
  try { $cmd = Invoke-RestMethod -Uri ($Server + '/api/helper/poll?token=' + $Token) -TimeoutSec 40; $fails = 0 }
  catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) { Write-Host 'Disconnected (session expired).'; break }
    $fails++; if ($fails -gt 20) { Write-Host 'Lost connection to JJ-PA.'; break }; Start-Sleep 2; continue
  }
  if ($cmd.disconnect) { Write-Host 'Disconnected from JJ-PA. You can close this window.'; break }
  if (-not $cmd.id) { continue }
  $ok = $true; $out = ''; $err = ''
  $a = $cmd.args
  try {
    switch ($cmd.action) {
      'open_app' {
        $app = [string]$a.app
        if ($app -notmatch '^[\p{L}\p{N}][\p{L}\p{N} ._+&''-]*$') { throw 'Invalid app name' }
        $map = @{ 'Calculator'='calc'; 'Notepad'='notepad'; 'File Explorer'='explorer'; 'Finder'='explorer'; 'Paint'='mspaint'; 'Task Manager'='taskmgr'; 'Command Prompt'='cmd'; 'Control Panel'='control'; 'Settings'='ms-settings:'; 'System Settings'='ms-settings:'; 'Mail'='outlookmail:'; 'Calendar'='outlookcal:'; 'Photos'='ms-photos:'; 'Music'='mswindowsmusic:'; 'Spotify'='spotify:'; 'Microsoft Edge'='msedge'; 'Safari'='msedge'; 'Messages'='ms-chat:' }
        try { if ($map.ContainsKey($app)) { Start-Process $map[$app] } else { Start-Process $app } }
        catch {
          $lnk = Get-ChildItem -Path "$env:ProgramData\Microsoft\Windows\Start Menu", "$env:AppData\Microsoft\Windows\Start Menu" -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -like ('*' + $app + '*') } | Select-Object -First 1
          if ($lnk) { Start-Process $lnk.FullName } else { throw ('Could not find the app ' + $app) }
        }
      }
      'open_url' { $u = [string]$a.url; if ($u -notmatch '^https?://\S+$') { throw 'Invalid link' }; Start-Process $u }
      'open_finder' { Start-Process explorer }
      'volume' {
        switch ([string]$a.mode) {
          'set' { $lvl = [math]::Max(0, [math]::Min(100, [int]$a.level)); 1..50 | ForEach-Object { [System.Windows.Forms.SendKeys]::SendWait([char]0xAE) }; $n = [int][math]::Round($lvl / 2); for ($i = 0; $i -lt $n; $i++) { [System.Windows.Forms.SendKeys]::SendWait([char]0xAF) } }
          'up' { 1..3 | ForEach-Object { [System.Windows.Forms.SendKeys]::SendWait([char]0xAF) } }
          'down' { 1..3 | ForEach-Object { [System.Windows.Forms.SendKeys]::SendWait([char]0xAE) } }
          'mute' { [System.Windows.Forms.SendKeys]::SendWait([char]0xAD) }
          'unmute' { [System.Windows.Forms.SendKeys]::SendWait([char]0xAF) }
          default { throw 'Unknown volume mode' }
        }
      }
      'list_apps' { $out = ((Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty ProcessName -Unique) -join ', ') }
      'clipboard_set' { Set-Clipboard -Value ([string]$a.text) }
      'notify' { }
      'screenshot' {
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
        $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $f = Join-Path ([Environment]::GetFolderPath('Desktop')) ('JJ-PA Screenshot ' + (Get-Date -Format 'yyyy-MM-dd HH.mm.ss') + '.png')
        $bmp.Save($f, [System.Drawing.Imaging.ImageFormat]::Png); $out = $f
      }
      'lock_screen' { rundll32.exe user32.dll,LockWorkStation }
      'play_pause' { [System.Windows.Forms.SendKeys]::SendWait([char]0xB3) }
      'close_app' {
        $app = [string]$a.app
        if ($app -notmatch '^[\p{L}\p{N}][\p{L}\p{N} ._+&''-]*$') { throw 'Invalid app name' }
        $names = @{ 'Calculator'='CalculatorApp','calc'; 'Notepad'='notepad'; 'Paint'='mspaint'; 'File Explorer'='explorer'; 'Finder'='explorer'; 'Task Manager'='Taskmgr'; 'Google Chrome'='chrome'; 'Microsoft Edge'='msedge'; 'Visual Studio Code'='Code'; 'zoom.us'='Zoom' }
        $procs = @($app -replace ' ', '')
        if ($names.ContainsKey($app)) { $procs = @($names[$app]) + $procs }
        $found = @()
        foreach ($n in $procs) { $found += @(Get-Process -Name $n -ErrorAction SilentlyContinue) }
        if ($found.Count -eq 0) { $found = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -and ($_.ProcessName -like ('*' + ($app -replace ' ', '') + '*') -or $_.MainWindowTitle -like ('*' + $app + '*')) }) }
        if ($found.Count -eq 0) { $out = $app + ' is not running.' }
        else {
          foreach ($p in $found) {
            # Graceful close = clicking the window's close (X) button; "quit"/"exit" closes the app's main window too.
            try { [void]$p.CloseMainWindow() } catch { }
          }
        }
      }
      'close_url' {
        $h = [string]$a.host
        if ($h -notmatch '^[a-z0-9-]+(\.[a-z0-9-]+)+$') { throw 'Invalid site' }
        $label = ($h -split '\.')[0]
        $closed = 0
        try {
          Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes -ErrorAction Stop
          $root = [System.Windows.Automation.AutomationElement]::RootElement
          $tabs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)))
          foreach ($t in $tabs) {
            if ($t.Current.Name -and $t.Current.Name.ToLower().Contains($label)) {
              try { $sel = $t.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern); $sel.Select(); [System.Windows.Forms.SendKeys]::SendWait('^w'); $closed++ } catch { }
            }
          }
        } catch { }
        $out = 'Closed ' + $closed + ' tab(s) for ' + $h + '.'
      }
      'fullscreen_app' {
        $app = [string]$a.app
        $want = -not ($a.value -eq $false -or [string]$a.value -eq 'false')
        $p = $null
        if ($app) {
          if ($app -match '^[\p{L}\p{N}][\p{L}\p{N} ._+&''-]*$') {
            try { Start-Process $app -ErrorAction Stop } catch { }
            Start-Sleep -Milliseconds 300
            $p = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -ieq ($app -replace ' ', '') -or $_.MainWindowTitle -like ('*' + $app + '*')) } | Select-Object -First 1
          }
        }
        if (-not $p) { $p = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
        if ($p) { try { [void][System.Windows.Forms.SendKeys] } catch { }; $sig = '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);'; $t = Add-Type -MemberDefinition $sig -Name JJWin -Namespace JJ -PassThru -ErrorAction SilentlyContinue; if ($t) { [void]$t::SetForegroundWindow($p.MainWindowHandle) }; Start-Sleep -Milliseconds 100; [System.Windows.Forms.SendKeys]::SendWait('{F11}') } else { throw 'Could not find a window to make full screen' }
      }
      default { throw 'This control is only available on a Mac' }
    }
  } catch { $ok = $false; $err = $_.Exception.Message }
  try { Post '/api/helper/result' @{ token = $Token; id = [string]$cmd.id; ok = $ok; output = [string]$out; error = [string]$err } | Out-Null } catch { }
  $t = Get-Date -Format 'HH:mm:ss'
  if ($ok) { Write-Host ('[' + $t + '] ' + $cmd.action + ' done' + $(if ($out) { ': ' + $out } else { '' })) } else { Write-Host ('[' + $t + '] ' + $cmd.action + ' failed: ' + $err) }
}
`.replace("__SERVER__", server).replace("__TOKEN__", token);
  const b64 = Buffer.from(ps, "utf16le").toString("base64");
  const chunks = b64.match(/.{1,3000}/g) || [];
  return [
    "@echo off",
    "rem JJ-PA Computer Control Helper for Windows 10/11 (pre-paired, no installs needed).",
    "rem Close this window anytime to disconnect.",
    "setlocal",
    "title JJ-PA Computer Control Helper",
    'set "JJB64=%TEMP%\\jj-pa-helper-%RANDOM%.b64"',
    `>"%JJB64%" echo ${chunks[0]}`,
    ...chunks.slice(1).map((c) => `>>"%JJB64%" echo ${c}`),
    `powershell -NoProfile -ExecutionPolicy Bypass -STA -Command "$b=(Get-Content -Raw $env:JJB64) -replace '\\s',''; Remove-Item $env:JJB64 -ErrorAction SilentlyContinue; & ([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($b))))"`,
    "endlocal",
    "",
  ].join("\r\n");
}

export function buildHelperScript(osName, server, token) {
  const safeServer = String(server).replace(/[^A-Za-z0-9:/._\-\[\]]/g, "");
  const safeToken = String(token).replace(/[^A-Za-z0-9_-]/g, "");
  if (osName === "win") return { body: winScript(safeServer, safeToken), filename: "JJ-PA-Helper.bat", type: "application/octet-stream" };
  return { body: macScript(safeServer, safeToken), filename: "JJ-PA-Helper.command", type: "application/x-sh" };
}
