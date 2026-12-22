/** JJ-PA Computer Control Helper bridge: per-browser-session tokens, command queue, pre-paired helper scripts. */

import crypto from "node:crypto";
import { MAC_ACTIONS, validateMacArgs, parseMacCommand, parseChainedCommands, detectGuardedRequest, GUARD_REPLIES, stripLead } from "./mac-commands.js";

export { detectGuardedRequest, GUARD_REPLIES, parseMacCommand };

export const ALLOWED_ACTIONS = new Set([
  "open_app", "open_url", "open_finder", "volume", "list_apps", "clipboard_set",
  "notify", "screenshot", "lock_screen", "play_pause",
  ...MAC_ACTIONS,
]);

const MAC_ONLY = new Set(MAC_ACTIONS);

/** Validate a command before it is queued. Returns sanitized command or null. */
export function validateCommand(cmd) {
  if (!cmd || !ALLOWED_ACTIONS.has(cmd.action)) return null;
  if (MAC_ONLY.has(cmd.action)) {
    const args = validateMacArgs(cmd.action, cmd.args);
    return args ? { action: cmd.action, args } : null;
  }
  const a = cmd.args || {};
  if (cmd.action === "open_app") { const app = sanitizeAppName(a.app); return app ? { action: cmd.action, args: { app } } : null; }
  if (cmd.action === "open_url") { const url = sanitizeUrl(a.url); return url ? { action: cmd.action, args: { url } } : null; }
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
};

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
  const name = stripAppNameTails(String(raw || "").trim().replace(/^(?:the|my)\s+/i, "")).replace(/^(?:the|my)\s+/i, "").replace(/[.!?]+$/, "").trim();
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

function parseSingleCommand(message, ctx = null) {
  const m = stripLead(message);
  const low = m.toLowerCase();
  let x;

  const guarded = detectGuardedRequest(m);
  if (guarded) return { action: "guarded", args: { kind: guarded } };
  const macCmd = parseMacCommand(m, ctx);
  if (macCmd) return macCmd;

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
  if (/^(?:open|go to|launch|play|watch|pull up)\s+(?:the\s+)?you\s*tube(?:\.com)?\s*$/i.test(m)) {
    return { action: "open_url", args: { url: "https://www.youtube.com/" } };
  }
  if ((x = /^(?:open|go to|launch|visit|pull up|take me to)\s+(?:the\s+)?(?:website\s+)?((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)\s*[.!]?$/i.exec(m))) {
    const url = sanitizeUrl(x[1]);
    if (url) return { action: "open_url", args: { url } };
  }
  if ((x = /^(?:open|launch|start|pull up|bring up)\s+(?:up\s+)?(?:the\s+|my\s+)?(.{1,60}?)\s*[.!?]*$/i.exec(m))) {
    const target = x[1].trim();
    if (/^(?:a\s+)?(?:new\s+)?(?:chat|conversation)\b/i.test(target)) return null;
    if (/^(?:settings|camera|microphone|mic|voice|sidebar|menu|up)\b/i.test(target)) return null;
    if (/\b(?:file|document|door|mind|heart|conversation)\b/i.test(target)) return null;
    const app = sanitizeAppName(target);
    if (app) return { action: "open_app", args: { app } };
  }
  return null;
}

/** Parse a user message into one or more ordered, allowlisted computer actions. */
export function parseComputerCommands(message, ctx = null) {
  return parseChainedCommands(message, parseSingleCommand, ctx);
}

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
    case "open_finder": return osName === "win" ? "Opened File Explorer on your Windows PC." : "Opened Finder on your " + dev + ".";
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

post() { curl -sS -m 15 -H 'Content-Type: application/json' -X POST --data "$2" "$SERVER$1"; }
jsonesc() {
  local v="$1" bs='\\' dq='"'
  v="\${v//"\$bs"/\$bs\$bs}"
  v="\${v//"\$dq"/\$bs\$dq}"
  v="\${v//$'\\n'/ }"
  v="\${v//$'\\t'/ }"
  printf '%s' "$v"
}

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
          res="$(osa - "$mto" "$mbody" <<'OSA'
-- JJ_MESSAGES_DRAFT
on run argv
  set recip to item 1 of argv
  set msgBody to item 2 of argv
  tell application "Messages" to activate
  delay 0.4
  tell application "System Events"
    tell process "Messages"
      keystroke "n" using command down
      delay 0.3
      keystroke recip
      key code 36
      delay 0.2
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
  delay 0.2
  tell application "System Events"
    tell process "Messages"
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

run_cmd() {
  local action="$1" args="$2" out="" ok=true err=""
  case "$action" in
    open_app)
      local app; app="$(aget "$args" app)"
      if [[ "$app" =~ ^[[:alnum:]][[:alnum:][:space:]._+\\&\\'-]*$ ]]; then
        open -a "$app" 2>/dev/null || { ok=false; err="Could not find the app $app"; }
      else ok=false; err="Invalid app name"; fi ;;
    open_url)
      local url; url="$(aget "$args" url)"
      if [[ "$url" =~ ^https?://[^[:space:]]+$ ]]; then open "$url" 2>/dev/null || { ok=false; err="Could not open the link"; }
      else ok=false; err="Invalid link"; fi ;;
    open_finder) open -a Finder 2>/dev/null || { ok=false; err="Could not open Finder"; } ;;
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
    *) run_extended "$action" "$args" || { ok=false; err="Unsupported action"; } ;;
  esac
  local okjson=false; $ok && okjson=true
  post /api/helper/result "{\\\"token\\\":\\\"$TOKEN\\\",\\\"id\\\":\\\"$ID\\\",\\\"ok\\\":$okjson,\\\"output\\\":\\\"$(jsonesc "$out")\\\",\\\"error\\\":\\\"$(jsonesc "$err")\\\"}" >/dev/null
  if $ok; then echo "[$(date +%H:%M:%S)] $action done"; else echo "[$(date +%H:%M:%S)] $action failed: $err"; fi
}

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
