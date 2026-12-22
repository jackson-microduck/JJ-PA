/**
 * 1:1 Stateful MacBook Neo (Mac17,5 / macOS 27.0.1) Replica Simulator for JJ-PA Training.
 * Zero PII. Models all 89 installed apps, dual displays + virtual display, Chrome tabs/windows,
 * Finder folders, Bluetooth, AirPlay, Wi-Fi, audio, appearance, Messages (synthetic), and Shortcuts.
 */

import { ALLOWED_ACTIONS, validateCommand } from "../src/helper.js";

export const INSTALLED_APPS = Object.freeze([
  "Activity Monitor", "AirPort Utility", "App Store", "Apps", "Audio MIDI Setup", "Automator",
  "Bambu Handy", "BambuStudio", "Blender", "Bluetooth File Exchange", "Books", "Calculator",
  "Calendar", "Canva", "CapCut", "Chess", "Clock", "ColorSync Utility", "Console", "Contacts",
  "Crazy Kick!", "Dictionary", "Digital Color Meter", "Discord", "Disk Utility", "DuckDuckGo",
  "FaceTime", "FindMy", "Font Book", "Freeform", "Games", "Google Chrome", "Grapher", "Grok Bot",
  "Home", "Image Capture", "Image Playground", "JJ-PA", "Journal", "Keynote", "Liftoff Micro Drones",
  "Magnifier", "Mail", "Maps", "Messages", "Migration Assistant", "Minecraft", "Mission Control",
  "Music", "News", "Notes", "Numbers", "Ollama", "Pages", "Passwords", "Phone", "Photo Booth",
  "Photos", "Podcasts", "Preview", "Print Center", "QuickTime Player", "Reminders", "Roblox",
  "RobloxStudio", "Safari", "Screen Sharing", "Screenshot", "Script Editor", "Shortcuts", "Siri",
  "Siri AI", "Spotify", "Steam", "Stickies", "Stocks", "System Information", "System Settings",
  "TV", "Terminal", "TextEdit", "Time Machine", "Tips", "Tower War", "VoiceMemos",
  "VoiceOver Utility", "Weather", "iMovie", "iPhone Mirroring",
]);

export const FINDER_FOLDERS = Object.freeze([
  "Desktop", "Documents", "Downloads", "JJ Memory", "Movies", "Music", "Pictures", "Home",
]);

const APP_MAP = new Map(INSTALLED_APPS.map((a) => [a.toLowerCase(), a]));
// Finder is always built into macOS CoreServices even though it's not in /Applications
APP_MAP.set("finder", "Finder");

export class MacReplica {
  constructor(options = {}) {
    this.model = "Mac17,5";
    this.modelName = "MacBook Neo";
    this.os = "mac";
    this.osVersion = "macOS 27.0.1";
    this.hostname = options.hostname || "Todd's MacBook Neo";
    this.installedApps = [...INSTALLED_APPS];
    this.loginItems = ["Steam", "Grok Bot", "Roblox", "JJ-PA"];

    // Displays: external DELL SE2422H (main) + Built-in Retina Display (Color LCD)
    this.displays = [
      { id: "main", name: "DELL SE2422H", builtin: false, main: true, width: 1920, height: 1080, hz: 75, origin: { x: 0, y: 0 } },
      { id: "builtin", name: "Built-in Retina Display", label: "Color LCD", builtin: true, main: false, width: 1408, height: 881, hz: 60, origin: { x: -1408, y: 0 } },
    ];
    this.virtualDisplay = {
      active: false,
      id: "virtual",
      name: "JJ Virtual Display",
      width: 1920,
      height: 1080,
      hz: 60,
      origin: { x: 1920, y: 0 },
    };

    // Audio & Appearance & Connectivity
    this.darkMode = true; // "Dark"
    this.volume = 13;
    this.muted = false;
    this.brightness = 70;
    this.audio = {
      output: "MacBook Neo Speakers",
      inputs: ["MacBook Neo Microphone", "JC14 Microphone"],
    };
    this.wifi = {
      enabled: true,
      interface: "en0",
      ssid: "Home-WiFi-5G",
      ip: "192.168.1.42",
      networks: ["Home-WiFi-5G", "Home-WiFi", "Guest-WiFi"],
    };
    this.bluetooth = {
      enabled: true,
      devices: [
        { name: "DualSense Edge Wireless Controller", kind: "Gamepad", paired: true, connected: false },
        { name: "iPad (63)", kind: "Tablet", paired: true, connected: false },
        { name: "JC14", kind: "Audio", paired: true, connected: false },
      ],
    };
    this.airplay = {
      activeDevice: null,
      audioDevice: null,
      devices: [
        { name: "Living Room TV", kind: "TV", audioOnly: false, connected: false },
        { name: "Bedroom HomePod", kind: "Speaker", audioOnly: true, connected: false },
        { name: "Studio Speaker", kind: "Speaker", audioOnly: true, connected: false },
      ],
      announcements: [],
    };
    this.focus = { active: false, mode: null };
    this.battery = { percent: 86, charging: true, source: "AC Power", keepAwake: false, displayAsleep: false };
    this.locked = false;
    this.clipboard = "";
    this.notifications = [];
    this.screenshots = [];
    this.openedSettingsPanes = [];
    this.media = { playing: false, track: "Lo-Fi Focus", artist: "Synth Lab" };
    this.shortcuts = ["Morning Setup", "Study Mode", "Game Mode"];
    this.shortcutsRun = [];

    // Finder folders
    this.finderFolders = [...FINDER_FOLDERS];
    this.finderWindows = [];

    // Synthetic Messages state (zero PII)
    this.messagesState = {
      threads: [
        { to: "Alex", messages: ["Hey, want to play Roblox later?"] },
        { to: "Sam", messages: ["See you at practice!"] },
      ],
      currentDraft: null,
      sentMessages: [],
      contacts: ["Mom", "Dad", "Alex", "Sam", "Jordan"],
    };

    this.scroll = { x: 0, y: 0 };
    this.lastClick = null;
    this.bambu = {
      open: false,
      file: null,
      sliced: false,
      printing: false,
      printer: "Waffles",
      printerModel: "Bambu Lab P1S",
    };

    // Running apps & windows
    this._nextWinId = 1;
    this.runningApps = new Map();
    this.windows = [];
    this.frontmostApp = "JJ-PA";
    this.redXCloses = [];
    this.quits = [];

    // Google Chrome state: existing window with JJ-PA tab (must never be overwritten unasked)
    this.chrome = {
      windows: [
        {
          id: "chrome-win-1",
          display: "main",
          tabs: [{ url: "https://jj-pa.onrender.com/", title: "JJ-PA", active: true }],
        },
      ],
    };

    // Seed initially open apps: JJ-PA on built-in screen (windowed) and Google Chrome on main display
    this._ensureAppRunning("JJ-PA", "builtin");
    this._ensureAppRunning("Google Chrome", "main");
    this.frontmostApp = "JJ-PA";

    this.commandLog = [];
  }

  /** Match an app name against the 89 installed macOS apps (case-insensitive, exact bundle name). */
  resolveInstalledApp(raw) {
    const key = String(raw || "").trim().toLowerCase();
    if (!key) return null;
    return APP_MAP.get(key) || null;
  }

  _defaultBounds(displayId) {
    if (displayId === "builtin") return { x: -1360, y: 60, width: 1200, height: 760 };
    if (displayId === "virtual") return { x: 1960, y: 40, width: 1600, height: 960 };
    return { x: 80, y: 60, width: 1440, height: 900 };
  }

  _ensureAppRunning(appName, displayId = "main") {
    let rec = this.runningApps.get(appName);
    if (!rec) {
      rec = { name: appName, launchedAt: Date.now(), launchCount: 0 };
      this.runningApps.set(appName, rec);
    }
    rec.launchCount += 1;
    let win = this.openWindowsFor(appName)[0];
    if (!win) {
      win = {
        id: this._nextWinId++,
        app: appName,
        display: displayId,
        bounds: this._defaultBounds(displayId),
        fullscreen: false,
        tiled: null,
        closed: false,
      };
      this.windows.push(win);
    }
    this.frontmostApp = appName;
    return { rec, win };
  }

  openWindowsFor(appName) {
    return this.windows.filter((w) => w.app === appName && !w.closed);
  }

  allOpenWindows() {
    return this.windows.filter((w) => !w.closed);
  }

  jjTabIntact() {
    const firstWin = this.chrome.windows[0];
    return Boolean(firstWin && firstWin.tabs.some((t) => t.url.includes("jj-pa")));
  }

  /** Attach this stateful replica directly to a HelperBridge session (in-memory, zero poll lag). */
  attachToBridge(bridge, session) {
    bridge.register(session.token, { os: "mac", hostname: this.hostname });
    const origDispatch = bridge.dispatch.bind(bridge);
    bridge.dispatch = async (s, cmd, timeoutMs = 10000) => {
      if (s && s.token === session.token) {
        if (!bridge.isConnected(s)) return { ok: false, error: "not_connected" };
        if (!ALLOWED_ACTIONS.has(cmd.action)) return { ok: false, error: "unsupported_action" };
        const safe = validateCommand(cmd);
        if (!safe) return { ok: false, error: "invalid_command" };
        bridge.touch(s);
        return this.execute(safe);
      }
      return origDispatch(s, cmd, timeoutMs);
    };
    return session;
  }

  /** Execute a validated JJ-PA helper command against the stateful MacBook Neo replica. */
  execute(cmd) {
    const action = cmd.action;
    const args = cmd.args || {};
    const res = this._run(action, args);
    this.commandLog.push({ action, args, result: res, at: Date.now() });
    return res;
  }

  _run(action, a) {
    switch (action) {
      case "open_app": {
        const resolved = this.resolveInstalledApp(a.app);
        if (!resolved) return { ok: false, error: `App not installed on MacBook Neo: ${a.app}` };
        const display = resolved === "JJ-PA" ? "builtin" : "main";
        this._ensureAppRunning(resolved, display);
        return { ok: true, output: `Opened ${resolved}` };
      }

      case "close_app": {
        const resolved = this.resolveInstalledApp(a.app) || a.app;
        const openWins = this.openWindowsFor(resolved);
        if (a.quit) {
          for (const w of openWins) w.closed = true;
          this.runningApps.delete(resolved);
          this.quits.push(resolved);
          if (this.frontmostApp === resolved) this.frontmostApp = "JJ-PA";
          return { ok: true, output: `Quit ${resolved}` };
        }
        // Red-X close: closes frontmost open window of the app without necessarily quitting
        if (openWins.length) {
          openWins[openWins.length - 1].closed = true;
          openWins[openWins.length - 1].fullscreen = false;
        }
        this.redXCloses.push(resolved);
        if (this.frontmostApp === resolved && !this.openWindowsFor(resolved).length) {
          this.frontmostApp = "JJ-PA";
        }
        return { ok: true, output: `Closed ${resolved} via red X` };
      }

      case "fullscreen_app": {
        const target = a.app ? (this.resolveInstalledApp(a.app) || a.app) : this.frontmostApp;
        const want = a.value !== false;
        const openWins = this.openWindowsFor(target);
        if (!this.runningApps.has(target) || !openWins.length) {
          return { ok: false, error: `${target} has no open window to change full screen` };
        }
        openWins[openWins.length - 1].fullscreen = want;
        this.frontmostApp = target;
        return { ok: true, output: want ? `${target} is now full screen` : `Exited full screen for ${target}` };
      }

      case "open_url": {
        const url = String(a.url || "");
        if (!/^https?:\/\//i.test(url)) return { ok: false, error: "Invalid URL" };
        this._ensureAppRunning("Google Chrome", "main");
        if (a.mode === "window") {
          const id = `chrome-win-${this.chrome.windows.length + 1}`;
          this.chrome.windows.push({
            id,
            display: "main",
            tabs: [{ url, title: url, active: true }],
          });
          return { ok: true, output: `Opened ${url} in new Chrome window` };
        }
        // mode === "tab" or default: add new tab to existing Chrome window (never clobber JJ tab)
        if (!this.chrome.windows.length) {
          this.chrome.windows.push({ id: "chrome-win-1", display: "main", tabs: [] });
        }
        const win = this.chrome.windows[this.chrome.windows.length - 1];
        for (const t of win.tabs) t.active = false;
        win.tabs.push({ url, title: url, active: true });
        return { ok: true, output: `Opened ${url} in new Chrome tab` };
      }

      case "close_url": {
        const host = String(a.host || "").toLowerCase();
        if (!host) return { ok: false, error: "Invalid host" };
        let closed = 0;
        for (const w of this.chrome.windows) {
          const before = w.tabs.length;
          w.tabs = w.tabs.filter((t) => !t.url.toLowerCase().includes(host));
          closed += before - w.tabs.length;
        }
        this.chrome.windows = this.chrome.windows.filter((w, i) => i === 0 || w.tabs.length > 0);
        return { ok: true, output: `Closed ${closed} tab(s) for ${host}` };
      }

      case "open_finder": {
        const folder = a.folder || "Home";
        if (!this.finderFolders.includes(folder)) {
          return { ok: false, error: `Unknown Finder folder: ${folder}` };
        }
        this._ensureAppRunning("Finder", "main");
        this.finderWindows.push({ folder, openedAt: Date.now() });
        return { ok: true, output: `Opened Finder (${folder})` };
      }

      case "volume": {
        if (a.mode === "set") {
          this.volume = Math.max(0, Math.min(100, Number(a.level)));
          if (this.volume > 0) this.muted = false;
        } else if (a.mode === "up") {
          this.volume = Math.min(100, this.volume + 12);
          this.muted = false;
        } else if (a.mode === "down") {
          this.volume = Math.max(0, this.volume - 12);
        } else if (a.mode === "mute") {
          this.muted = true;
        } else if (a.mode === "unmute") {
          this.muted = false;
        }
        return { ok: true, output: `Volume ${this.volume}%, muted=${this.muted}` };
      }

      case "appearance": {
        if (a.feature === "dark_mode") {
          if (a.value === "on") this.darkMode = true;
          else if (a.value === "off") this.darkMode = false;
          else if (a.value === "toggle") this.darkMode = !this.darkMode;
          return { ok: true, output: `Dark mode is now ${this.darkMode ? "on" : "off"}.` };
        }
        if (a.feature === "brightness") {
          if (a.value === "up") this.brightness = Math.min(100, this.brightness + 15);
          else if (a.value === "down") this.brightness = Math.max(0, this.brightness - 15);
          else if (typeof a.value === "number") this.brightness = Math.max(0, Math.min(100, a.value));
          return { ok: true, output: `Brightness set to ${this.brightness}%.` };
        }
        return { ok: true, output: "Appearance updated." };
      }

      case "wifi": {
        if (a.op === "on") { this.wifi.enabled = true; return { ok: true, output: "Wi-Fi turned on." }; }
        if (a.op === "off") { this.wifi.enabled = false; return { ok: true, output: "Wi-Fi turned off." }; }
        if (a.op === "status") return { ok: true, output: `Wi-Fi (${this.wifi.interface}) is ${this.wifi.enabled ? "on" : "off"}, connected to ${this.wifi.ssid}.` };
        if (a.op === "list_networks") return { ok: true, output: `Networks: ${this.wifi.networks.join(", ")}` };
        if (a.op === "connect") { this.wifi.enabled = true; this.wifi.ssid = a.ssid || this.wifi.ssid; return { ok: true, output: `Connected to ${this.wifi.ssid}.` }; }
        if (a.op === "ip_info") return { ok: true, output: `IP address on ${this.wifi.interface}: ${this.wifi.ip}` };
        if (a.op === "open_settings") { this.openedSettingsPanes.push("wifi"); return { ok: true, output: "Opened Wi-Fi settings." }; }
        return { ok: true, output: "Wi-Fi updated." };
      }

      case "bluetooth": {
        const findBt = (name) => {
          const q = String(name || "").toLowerCase();
          return this.bluetooth.devices.find((d) => d.name.toLowerCase() === q || d.name.toLowerCase().includes(q));
        };
        if (a.op === "on") { this.bluetooth.enabled = true; return { ok: true, output: "Bluetooth turned on." }; }
        if (a.op === "off") { this.bluetooth.enabled = false; return { ok: true, output: "Bluetooth turned off." }; }
        if (a.op === "toggle") { this.bluetooth.enabled = !this.bluetooth.enabled; return { ok: true, output: `Bluetooth is now ${this.bluetooth.enabled ? "on" : "off"}.` }; }
        if (a.op === "status") return { ok: true, output: `Bluetooth is ${this.bluetooth.enabled ? "on" : "off"}.` };
        if (a.op === "list_devices") return { ok: true, output: `Paired Bluetooth devices: ${this.bluetooth.devices.map((d) => d.name).join(", ")}.` };
        if (a.op === "connect") {
          const dev = findBt(a.device);
          if (!dev) return { ok: false, error: `Bluetooth device not found: ${a.device}` };
          this.bluetooth.enabled = true;
          dev.connected = true;
          return { ok: true, output: `Connected to ${dev.name}.` };
        }
        if (a.op === "disconnect") {
          const dev = findBt(a.device);
          if (!dev) return { ok: false, error: `Bluetooth device not found: ${a.device}` };
          dev.connected = false;
          return { ok: true, output: `Disconnected from ${dev.name}.` };
        }
        if (a.op === "announce") {
          const dev = findBt(a.device);
          if (!dev) return { ok: false, error: `Bluetooth device not found: ${a.device}` };
          this.airplay.announcements.push({ via: "bluetooth", device: dev.name, text: a.text });
          return { ok: true, output: `Announced on ${dev.name} and returned to ${this.audio.output}.` };
        }
        if (a.op === "open_settings") { this.openedSettingsPanes.push("bluetooth"); return { ok: true, output: "Opened Bluetooth settings." }; }
        return { ok: true, output: "Bluetooth updated." };
      }

      case "airplay": {
        const findAp = (name) => {
          const q = String(name || "").toLowerCase();
          return this.airplay.devices.find((d) => d.name.toLowerCase() === q || d.name.toLowerCase().includes(q));
        };
        if (a.op === "list_devices") return { ok: true, output: `AirPlay devices: ${this.airplay.devices.map((d) => d.name).join(", ")}.` };
        if (a.op === "status") return { ok: true, output: this.airplay.activeDevice ? `AirPlay active on ${this.airplay.activeDevice}.` : "AirPlay is not active." };
        if (a.op === "connect") {
          const dev = findAp(a.device);
          if (!dev) return { ok: false, error: `AirPlay device not found: ${a.device}` };
          dev.connected = true;
          this.airplay.activeDevice = dev.name;
          return { ok: true, output: `Connected AirPlay to ${dev.name}.` };
        }
        if (a.op === "audio") {
          const dev = findAp(a.device);
          if (!dev) return { ok: false, error: `AirPlay speaker not found: ${a.device}` };
          dev.connected = true;
          this.airplay.audioDevice = dev.name;
          this.audio.output = dev.name;
          return { ok: true, output: `Switched audio output to ${dev.name}.` };
        }
        if (a.op === "disconnect") {
          for (const d of this.airplay.devices) d.connected = false;
          this.airplay.activeDevice = null;
          this.airplay.audioDevice = null;
          this.audio.output = "MacBook Neo Speakers";
          return { ok: true, output: "Disconnected AirPlay." };
        }
        if (a.op === "announce") {
          const dev = findAp(a.device);
          if (!dev) return { ok: false, error: `AirPlay device not found: ${a.device}` };
          this.airplay.announcements.push({ via: "airplay", device: dev.name, text: a.text });
          return { ok: true, output: `Said "${a.text}" on ${dev.name} and returned to ${this.audio.output}.` };
        }
        return { ok: true, output: "Opened AirPlay menu." };
      }

      case "virtual_display": {
        if (a.op === "create") { this.virtualDisplay.active = true; return { ok: true, output: "Virtual display is ready." }; }
        if (a.op === "destroy") { this.virtualDisplay.active = false; return { ok: true, output: "Virtual display turned off." }; }
        if (a.op === "list_displays") {
          const list = [...this.displays, ...(this.virtualDisplay.active ? [this.virtualDisplay] : [])];
          return { ok: true, output: list.map((d) => `${d.name} (${d.width}x${d.height})`).join(", ") };
        }
        return { ok: true, output: this.virtualDisplay.active ? "Virtual display is running." : "Virtual display is off." };
      }

      case "move_window_to_display": {
        const resolved = this.resolveInstalledApp(a.app) || a.app;
        const wins = this.openWindowsFor(resolved);
        if (!wins.length) this._ensureAppRunning(resolved, "main");
        const w = this.openWindowsFor(resolved)[0];
        const targetDisp = a.display === "virtual" ? "virtual" : "main";
        if (targetDisp === "virtual") this.virtualDisplay.active = true;
        w.display = targetDisp;
        w.bounds = this._defaultBounds(targetDisp);
        return { ok: true, output: `Moved ${resolved} to ${targetDisp} display.` };
      }

      case "slide_window_to_main": {
        const resolved = this.resolveInstalledApp(a.app) || a.app;
        const wins = this.openWindowsFor(resolved);
        if (!wins.length) return { ok: false, error: `No open window for ${resolved}` };
        wins[0].display = "main";
        wins[0].bounds = this._defaultBounds("main");
        this.frontmostApp = resolved;
        return { ok: true, output: `Slid ${resolved} to main display.` };
      }

      case "tile_window": {
        const resolved = this.resolveInstalledApp(a.app) || a.app;
        const wins = this.openWindowsFor(resolved);
        if (!wins.length) this._ensureAppRunning(resolved, "main");
        this.openWindowsFor(resolved)[0].tiled = a.position || "maximize";
        return { ok: true, output: `Tiled ${resolved} ${a.position}.` };
      }

      case "list_windows": {
        const open = this.allOpenWindows().map((w) => `${w.app} (${w.display})`);
        return { ok: true, output: open.join(", ") || "No open windows." };
      }

      case "list_apps": {
        const open = [...this.runningApps.keys()];
        return { ok: true, output: open.join(", ") };
      }

      case "screenshot": {
        const file = `/Users/todd/Desktop/JJ-PA Screenshot ${this.screenshots.length + 1}.png`;
        this.screenshots.push(file);
        return { ok: true, output: file };
      }

      case "lock_screen": {
        this.locked = true;
        return { ok: true, output: "Screen locked." };
      }

      case "battery": {
        if (a.op === "keep_awake") { this.battery.keepAwake = true; return { ok: true, output: "Keeping your Mac awake." }; }
        if (a.op === "sleep_display") { this.battery.displayAsleep = true; return { ok: true, output: "Put the display to sleep." }; }
        return { ok: true, output: `Battery is at ${this.battery.percent}% (${this.battery.source}).` };
      }

      case "focus": {
        if (a.op === "status") return { ok: true, output: this.focus.active ? `Focus is on (${this.focus.mode}).` : "Focus is off." };
        this.focus.active = true;
        this.focus.mode = a.name || "Do Not Disturb";
        return { ok: true, output: `Focus updated (${this.focus.mode}).` };
      }

      case "settings": {
        const pane = a.pane || "general";
        this._ensureAppRunning("System Settings", "main");
        this.openedSettingsPanes.push(pane);
        return { ok: true, output: `Opened System Settings (${pane}).` };
      }

      case "shortcuts": {
        if (a.op === "list") return { ok: true, output: this.shortcuts.join(", ") };
        this.shortcutsRun.push(a.name);
        return { ok: true, output: `Ran shortcut ${a.name}.` };
      }

      case "media":
      case "play_pause": {
        if (a.op === "status") return { ok: true, output: `${this.media.playing ? "Playing" : "Paused"}: ${this.media.track} by ${this.media.artist}.` };
        if (a.op === "next") return { ok: true, output: "Skipped to next track." };
        if (a.op === "previous") return { ok: true, output: "Went to previous track." };
        this.media.playing = !this.media.playing;
        return { ok: true, output: this.media.playing ? "Resumed playback." : "Paused playback." };
      }

      case "system_info": {
        if (a.op === "version") return { ok: true, output: `${this.osVersion} on ${this.modelName} (${this.model}).` };
        if (a.op === "frontmost") return { ok: true, output: `Frontmost app: ${this.frontmostApp}.` };
        if (a.op === "displays") return { ok: true, output: this.displays.map((d) => `${d.name} ${d.width}x${d.height}@${d.hz}Hz`).join(", ") };
        return { ok: true, output: `${this.modelName} (${this.model}), ${this.osVersion}, ${this.installedApps.length} apps installed.` };
      }

      case "iphone_mirroring": {
        if (a.op === "open") {
          const disp = a.background ? "virtual" : "main";
          if (disp === "virtual") this.virtualDisplay.active = true;
          this._ensureAppRunning("iPhone Mirroring", disp);
          return { ok: true, output: `Opened iPhone Mirroring on ${disp} display.` };
        }
        if (a.op === "close") {
          for (const w of this.openWindowsFor("iPhone Mirroring")) w.closed = true;
          this.runningApps.delete("iPhone Mirroring");
          return { ok: true, output: "Closed iPhone Mirroring." };
        }
        if (a.op === "move_to_virtual_display") {
          this.virtualDisplay.active = true;
          this._ensureAppRunning("iPhone Mirroring", "virtual");
          this.openWindowsFor("iPhone Mirroring")[0].display = "virtual";
          return { ok: true, output: "Moved iPhone Mirroring to virtual display." };
        }
        if (a.op === "slide_to_main") {
          this._ensureAppRunning("iPhone Mirroring", "main");
          this.openWindowsFor("iPhone Mirroring")[0].display = "main";
          return { ok: true, output: "Slid iPhone Mirroring to main display." };
        }
        if (a.op === "open_settings") {
          this.openedSettingsPanes.push("iphone_mirroring");
          return { ok: true, output: "Opened iPhone Mirroring settings." };
        }
        return { ok: true, output: this.runningApps.has("iPhone Mirroring") ? "iPhone Mirroring is running." : "iPhone Mirroring is not running." };
      }

      case "nearby_devices": {
        this.openedSettingsPanes.push("nearby_devices");
        return { ok: true, output: "Opened Control Nearby Devices." };
      }

      case "chrome_tab": {
        this._ensureAppRunning("Google Chrome", "main");
        if (!this.chrome.windows.length) this.chrome.windows.push({ id: "chrome-win-1", display: "main", tabs: [] });
        const win = this.chrome.windows[this.chrome.windows.length - 1];
        if (!win.tabs.length) win.tabs.push({ url: "https://jj-pa.onrender.com/", title: "JJ-PA", active: true });
        const idx = Math.max(0, win.tabs.findIndex((t) => t.active));
        if (a.op === "close") {
          const tab = win.tabs[idx];
          if (tab && /jj-pa/.test(tab.url)) return { ok: false, error: "Refusing to close the JJ-PA tab" };
          win.tabs.splice(idx, 1);
          if (!win.tabs.length) win.tabs.push({ url: "chrome://newtab", title: "New Tab", active: true });
          else win.tabs[Math.min(idx, win.tabs.length - 1)].active = true;
          return { ok: true, output: "Closed the current Chrome tab." };
        }
        if (a.op === "next" || a.op === "prev") {
          const n = win.tabs.length;
          const next = a.op === "next" ? (idx + 1) % n : (idx - 1 + n) % n;
          win.tabs.forEach((t, i) => { t.active = i === next; });
          return { ok: true, output: `Switched to tab ${win.tabs[next].title || win.tabs[next].url}` };
        }
        if (a.op === "switch") {
          const q = String(a.query || "").toLowerCase();
          const hit = win.tabs.find((t) => (t.title || "").toLowerCase().includes(q) || (t.url || "").toLowerCase().includes(q));
          if (!hit) return { ok: false, error: `No Chrome tab matching ${a.query}` };
          win.tabs.forEach((t) => { t.active = t === hit; });
          return { ok: true, output: `Switched to ${hit.title || hit.url}` };
        }
        win.tabs.forEach((t) => { t.active = false; });
        win.tabs.push({ url: "chrome://newtab", title: "New Tab", active: true });
        return { ok: true, output: "Opened a new Chrome tab." };
      }

      case "screen": {
        if (a.op === "switch") {
          const resolved = this.resolveInstalledApp(a.app) || a.app;
          this._ensureAppRunning(resolved, resolved === "JJ-PA" ? "builtin" : "main");
          return { ok: true, output: `Switched to ${resolved}.` };
        }
        if (a.op === "scroll") {
          const amt = Number(a.amount) || 3;
          if (a.direction === "up") this.scroll.y = Math.max(0, this.scroll.y - amt * 80);
          else if (a.direction === "down") this.scroll.y += amt * 80;
          else if (a.direction === "left") this.scroll.x = Math.max(0, this.scroll.x - amt * 80);
          else this.scroll.x += amt * 80;
          return { ok: true, output: `Scrolled ${a.direction}.` };
        }
        if (a.op === "click") {
          this.lastClick = a.target;
          return { ok: true, output: `Clicked ${a.target}.` };
        }
        this.screenshots.push("screen-look");
        return { ok: true, output: `Frontmost app: ${this.frontmostApp}. Scroll ${this.scroll.x},${this.scroll.y}.` };
      }

      case "bambu": {
        this._ensureAppRunning("BambuStudio", "main");
        this.bambu.open = true;
        if (a.op === "open_file") {
          this.bambu.file = a.file || "latest.stl";
          this.bambu.sliced = false;
          this.bambu.printing = false;
          return { ok: true, output: `Opened ${this.bambu.file} in Bambu Studio.` };
        }
        if (a.op === "slice") {
          if (!this.bambu.file) this.bambu.file = "latest.stl";
          this.bambu.sliced = true;
          return { ok: true, output: "Sliced the current plate in Bambu Studio." };
        }
        if (a.op === "print") {
          if (!a.confirm) return { ok: false, error: "Print requires explicit confirmation" };
          if (!this.bambu.sliced) this.bambu.sliced = true;
          this.bambu.printing = true;
          return { ok: true, output: "Started the print on Waffles (Bambu Lab P1S)." };
        }
        if (a.op === "status") {
          return { ok: true, output: `Bambu Studio ${this.bambu.open ? "running" : "idle"}; file=${this.bambu.file || "none"}; sliced=${this.bambu.sliced}; printing=${this.bambu.printing}; printer=Waffles.` };
        }
        return { ok: true, output: "Opened Bambu Studio." };
      }

      case "messages": {
        this._ensureAppRunning("Messages", "main");
        if (a.op === "draft") {
          const contacts = this.messagesState.contacts || [];
          const hit = contacts.find((c) => c.toLowerCase() === String(a.to || "").toLowerCase());
          const to = hit || a.to;
          this.messagesState.currentDraft = { to, body: a.body };
          return { ok: true, output: `Drafted message to ${to}: "${a.body}" (not sent).` };
        }
        if (a.op === "send") {
          if (!a.explicit_send) return { ok: false, error: "Blocked unasked send" };
          if (!this.messagesState.currentDraft) return { ok: false, error: "No draft ready to send" };
          this.messagesState.sentMessages.push({ ...this.messagesState.currentDraft, sentAt: Date.now() });
          const sentTo = this.messagesState.currentDraft.to;
          this.messagesState.currentDraft = null;
          return { ok: true, output: `Sent message to ${sentTo}.` };
        }
        return { ok: true, output: "Opened Messages." };
      }

      case "clipboard_set": {
        this.clipboard = String(a.text || "");
        return { ok: true, output: "Copied to clipboard." };
      }

      case "notify": {
        this.notifications.push({ title: "JJ-PA", at: Date.now() });
        return { ok: true, output: "Notification sent." };
      }

      default:
        return { ok: false, error: `Unhandled action in replica: ${action}` };
    }
  }
}
