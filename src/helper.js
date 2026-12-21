/** JJ-PA Computer Control Helper bridge: per-browser-session tokens, command queue, pre-paired helper scripts. */

import crypto from "node:crypto";

export const ALLOWED_ACTIONS = new Set([
  "open_app", "open_url", "open_finder", "volume", "list_apps", "clipboard_set",
  "notify", "screenshot", "lock_screen", "play_pause",
]);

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

export function sanitizeAppName(raw) {
  const name = String(raw || "").trim().replace(/^(?:the|my)\s+/i, "").replace(/\s+(?:app|application)$/i, "").replace(/[.!?]+$/, "").trim();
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

/** Parse a user message into a structured, allowlisted computer action, or null. */
export function parseComputerCommand(message) {
  const m = String(message || "").trim()
    .replace(/^(?:hey |ok |okay )?(?:jj|jarvis)[,:]?\s*/i, "")
    .replace(/^(?:please|can you|could you|would you)\s+/i, "")
    .replace(/[,\s]+(?:please|for me|now|thanks|thank you)\s*[.!?]*$/i, "")
    .replace(/^please\s+/i, "");
  const low = m.toLowerCase();
  let x;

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
  "I can control your Mac or Windows computer once the JJ-PA Helper is connected from that computer. Phones can't run the helper, so open JJ-PA on your laptop to connect it.";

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
        queue: [], waiters: [], pending: new Map(),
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

  forSession(sid) {
    return this.byToken.get(this.bySession.get(sid)) || null;
  }

  emit(s) {
    const v = this.view(s);
    delete v.token;
    this.bus?.publish("helper_status", { helper_token: s.token, ...v });
  }

  register(token, osName, hostname) {
    const s = this.get(token);
    if (!s) return null;
    s.registered = true;
    s.disconnectRequested = false;
    s.os = osName === "win" || osName === "windows" ? "win" : "mac";
    s.hostname = cleanText(hostname, 80) || null;
    s.lastSeen = this.now();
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
HOST="$(scutil --get ComputerName 2>/dev/null || hostname)"
cd "$HOME" 2>/dev/null
xattr -d com.apple.quarantine "$0" >/dev/null 2>&1

post() { curl -sS -m 15 -H 'Content-Type: application/json' -X POST --data "$2" "$SERVER$1"; }
jsonesc() { /usr/bin/python3 -c 'import sys,json; print(json.dumps(sys.stdin.read().strip()))'; }

clear
echo "=============================================="
echo "  JJ-PA Computer Control Helper"
echo "=============================================="
echo "Connecting to $SERVER ..."
REG=$(post /api/helper/register "{\\\"token\\\":\\\"$TOKEN\\\",\\\"os\\\":\\\"mac\\\",\\\"hostname\\\":$(printf '%s' "$HOST" | jsonesc)}")
if ! printf '%s' "$REG" | grep -q '"ok":true'; then
  echo "Could not connect. Open JJ-PA in your browser and click Download Helper again to get a fresh copy."
  read -r -p "Press Return to close." _
  exit 1
fi
echo ""
echo "JJ-PA Computer Control Connected! Keep this window open or minimize it."
echo "Close it anytime to disconnect."
echo ""
osascript -e 'display notification "JJ-PA Computer Control Connected" with title "JJ-PA Helper"' >/dev/null 2>&1

jget() { printf '%s' "$1" | /usr/bin/python3 -c 'import sys,json
try:
  d=json.load(sys.stdin)
except Exception:
  d={}
k=sys.argv[1]
if k=="args":
  print(json.dumps(d.get("args") or {}))
else:
  v=d.get(k,"")
  print("" if v is None else v)' "$2" 2>/dev/null; }
aget() { printf '%s' "$1" | /usr/bin/python3 -c 'import sys,json
try:
  a=json.load(sys.stdin)
except Exception:
  a={}
v=a.get(sys.argv[1],"")
print("" if v is None else v)' "$2" 2>/dev/null; }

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
    *) ok=false; err="Unsupported action" ;;
  esac
  local okjson=false; $ok && okjson=true
  post /api/helper/result "{\\\"token\\\":\\\"$TOKEN\\\",\\\"id\\\":\\\"$ID\\\",\\\"ok\\\":$okjson,\\\"output\\\":$(printf '%s' "$out" | jsonesc),\\\"error\\\":$(printf '%s' "$err" | jsonesc)}" >/dev/null
  if $ok; then echo "[$(date +%H:%M:%S)] $action done"; else echo "[$(date +%H:%M:%S)] $action failed: $err"; fi
}

FAILS=0
while true; do
  RESP=$(curl -sS -m 40 -w '\\n%{http_code}' "$SERVER/api/helper/poll?token=$TOKEN" 2>/dev/null)
  CODE=$(printf '%s' "$RESP" | tail -n1)
  BODY=$(printf '%s' "$RESP" | sed '$d')
  if [ "$CODE" = "404" ]; then echo "Disconnected (session expired)."; break; fi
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
      default { throw 'Unsupported action' }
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
