/** Extended, strictly allowlisted Mac controls: parsing, validation, replies, and the macOS shell implementation. */

export const MAC_ACTIONS = [
  "virtual_display", "move_window_to_display", "slide_window_to_main", "list_windows", "tile_window",
  "airplay", "bluetooth", "nearby_devices", "iphone_mirroring", "wifi", "appearance", "focus",
  "settings", "battery", "shortcuts", "media", "system_info",
];

export const MAC_OPS = {
  virtual_display: ["status", "create", "destroy", "list_displays"],
  airplay: ["status", "open_menu", "connect", "disconnect"],
  bluetooth: ["status", "list_devices", "on", "off", "toggle", "connect", "disconnect", "open_settings"],
  nearby_devices: ["open", "status", "guide"],
  iphone_mirroring: ["open", "status", "move_to_virtual_display", "slide_to_main", "close", "open_settings"],
  wifi: ["status", "on", "off", "open_settings"],
  focus: ["status", "open_menu", "run_shortcut"],
  battery: ["status", "keep_awake", "sleep_display"],
  shortcuts: ["list", "run"],
  media: ["play_pause", "next", "previous", "status"],
  system_info: ["summary", "version", "frontmost", "apps", "displays", "memory"],
  move_window_to_display: ["virtual", "main"],
  tile_window: ["left", "right", "maximize"],
};

export const SETTINGS_PANES = {
  wifi: "com.apple.wifi-settings-extension",
  bluetooth: "com.apple.BluetoothSettings",
  displays: "com.apple.Displays-Settings.extension",
  airplay: "com.apple.Displays-Settings.extension",
  sound: "com.apple.Sound-Settings.extension",
  accessibility: "com.apple.Accessibility-Settings.extension",
  nearby_devices: "com.apple.Accessibility-Settings.extension",
  privacy: "com.apple.settings.PrivacySecurity.extension",
  battery: "com.apple.Battery-Settings.extension",
  notifications: "com.apple.Notifications-Settings.extension",
  focus: "com.apple.Focus-Settings.extension",
  general: "com.apple.systempreferences.GeneralSettings",
  keyboard: "com.apple.Keyboard-Settings.extension",
  trackpad: "com.apple.Trackpad-Settings.extension",
  sharing: "com.apple.Sharing-Settings.extension",
  desktop: "com.apple.Desktop-Settings.extension",
  iphone_mirroring: "com.apple.Desktop-Settings.extension",
};

const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._+'’()&-]{0,79}$/u;
export function safeName(raw) {
  const s = String(raw || "").trim().replace(/^(?:the|my)\s+/i, "").replace(/[.!?]+$/, "").trim();
  return s && NAME_RE.test(s) ? s : null;
}

const DANGEROUS = /\brm\s|\brmdir\b|\bunlink\b|\bsudo\b|\bmkfs\b|\bdd\s+if=|\bcurl\b.*(-o|-O|--output)|\bwget\b|[;&|`$><]|\$\(/;

/** Requests that would delete, download, send, or navigate away: never executed by the helper. */
export function detectGuardedRequest(message) {
  const low = String(message || "").toLowerCase();
  if (/\b(?:delete|remove|erase|trash|uninstall|wipe|empty)\b.*\b(?:files?|folders?|directory|directories|apps?|applications?|documents?|downloads?|photos?|trash|desktop|disk)\b/.test(low)
    || /^(?:please\s+)?(?:delete|remove|trash|uninstall)\b/.test(low.trim()) || /\b(?:rm -rf|rmdir|unlink)\b/.test(low)) return "delete";
  if (/\b(?:download|save)\b.*\b(?:file|installer|\.dmg|\.pkg|\.zip|\.stl|from the internet|from tinkercad)\b|\bdownload\s+(?!helper)\S+/.test(low) && !/download helper/.test(low)) return "download";
  if (/\b(?:send|text|imessage|email|reply to)\b.*\b(?:message|text|email|him|her|them|mom|dad|[A-Z][a-z]+)\b/i.test(String(message || "")) && /\b(?:send|text|email)\b/.test(low) && !/\bnotification\b/.test(low)) return "send";
  return null;
}

export const GUARD_REPLIES = {
  delete: "I won't delete or remove any files, folders, or apps unless you explicitly ask me to, and even then I'll confirm with you first. Nothing was deleted.",
  download: "I won't download any files unless you explicitly ask me to. Nothing was downloaded.",
  send: "I won't send messages or emails to anyone unless you explicitly ask me to. Nothing was sent.",
};

const PANE_WORDS = {
  "wi-fi": "wifi", wifi: "wifi", bluetooth: "bluetooth", displays: "displays", display: "displays", airplay: "displays",
  sound: "sound", accessibility: "accessibility", "control nearby devices": "nearby_devices", "nearby devices": "nearby_devices",
  privacy: "privacy", "privacy & security": "privacy", "privacy and security": "privacy", battery: "battery",
  notifications: "notifications", focus: "focus", general: "general", keyboard: "keyboard", trackpad: "trackpad",
  sharing: "sharing", "desktop & dock": "desktop", "desktop and dock": "desktop",
};

/** Parse extended Mac commands. Returns {action,args} or null. */
export function parseMacCommand(message) {
  const m = String(message || "").trim()
    .replace(/^(?:hey |ok |okay )?(?:jj|jarvis)[,:]?\s*/i, "")
    .replace(/^(?:please|can you|could you|would you)\s+/i, "")
    .replace(/[,\s]+(?:please|for me|now|thanks|thank you)\s*[.!?]*$/i, "")
    .replace(/^please\s+/i, "");
  const low = m.toLowerCase().replace(/[.!?]+$/, "");
  let x;
  const cmd = (action, args = {}) => ({ action, args });

  // iPhone Mirroring
  if (/iphone mirror(?:ing)?/.test(low) && !/settings/.test(low)) {
    if (/\b(?:close|quit|exit|stop)\b/.test(low)) return cmd("iphone_mirroring", { op: "close" });
    if (/\b(?:slide|move|bring|put)\b.*\b(?:main|laptop|my)\s+(?:screen|display)\b|\bslide\b.*\bover\b|\bbring\b.*\bfront\b/.test(low)) return cmd("iphone_mirroring", { op: "slide_to_main" });
    if (/\b(?:move|put|send)\b.*\b(?:virtual|hidden|fake|background)\b/.test(low)) return cmd("iphone_mirroring", { op: "move_to_virtual_display" });
    if (/\b(?:status|is|running|which display|where)\b/.test(low) && !/\b(?:open|launch|start)\b/.test(low)) return cmd("iphone_mirroring", { op: "status" });
    if (/\b(?:open|launch|start|show|mirror)\b/.test(low)) return cmd("iphone_mirroring", { op: "open", background: /\b(?:background|virtual|hidden|fake)\b/.test(low) });
  }
  if (/iphone mirror(?:ing)?/.test(low) && /settings/.test(low)) return cmd("iphone_mirroring", { op: "open_settings" });

  // Nearby devices
  if (/\b(?:control )?nearby devices\b/.test(low)) {
    if (/\b(?:status|guide|permission|how)\b/.test(low)) return cmd("nearby_devices", { op: "guide" });
    return cmd("nearby_devices", { op: "open" });
  }

  if (/^(?:list|show|what) (?:the |my )?(?:open )?windows\b/.test(low)) return cmd("list_windows");
  if (/^(?:list|show|what) (?:the |my )?(?:connected )?displays\b/.test(low)) return cmd("virtual_display", { op: "list_displays" });
  if ((x = /^(?:move|send|put)\s+(.+?)(?:'s)?\s+(?:window\s+)?(?:to|onto|on)\s+(?:the\s+)?(?:virtual|hidden|fake|background)\s+(?:display|screen)$/i.exec(m))) {
    const app = safeName(x[1]); if (app) return cmd("move_window_to_display", { app, display: "virtual" });
  }
  if ((x = /^(?:slide|move|bring)\s+(.+?)(?:'s)?\s+(?:window\s+)?(?:back\s+)?(?:over\s+)?(?:to|onto)\s+(?:the\s+|my\s+)?(?:main|laptop)\s+(?:display|screen)$/i.exec(m))
    || (x = /^slide\s+(.+?)\s+over$/i.exec(m))) {
    const app = safeName(x[1]); if (app) return cmd("slide_window_to_main", { app });
  }
  if ((x = /^tile\s+(.+?)\s+(?:to\s+the\s+|on\s+the\s+)?(left|right)$/i.exec(m)) || (x = /^(maximize)\s+(.+)$/i.exec(m))) {
    const app = safeName(x[1].toLowerCase() === "maximize" ? x[2] : x[1]);
    if (app) return cmd("tile_window", { app, position: x[1].toLowerCase() === "maximize" ? "maximize" : x[2].toLowerCase() });
  }


  // Virtual display & windows
  if (/\b(?:virtual|fake|hidden) (?:display|screen)\b/.test(low)) {
    if (/\b(?:close|destroy|remove|stop|turn off|disable)\b/.test(low)) return cmd("virtual_display", { op: "destroy" });
    if (/\b(?:create|start|make|enable|turn on|set up|open)\b/.test(low)) return cmd("virtual_display", { op: "create" });
    if (/\blist\b/.test(low)) return cmd("virtual_display", { op: "list_displays" });
    return cmd("virtual_display", { op: "status" });
  }
  // AirPlay
  if (/\bairplay\b|\bscreen mirroring\b/.test(low)) {
    if (/\b(?:disconnect|stop|turn off|end)\b/.test(low)) return cmd("airplay", { op: "disconnect" });
    if ((x = /\b(?:connect|airplay|mirror|cast)\s+(?:to|on)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:in\s+)?(mirror|extend)(?:ed|ing)?(?:\s+mode)?)?$/i.exec(m))) {
      const device = safeName(x[1].replace(/\s+(?:with|using)\s+(?:the\s+)?virtual display$/i, ""));
      if (device && !/^(?:tv|the tv)$/i.test(device)) return cmd("airplay", { op: "connect", device, mode: /virtual|extend/.test(low) ? "extend" : "mirror" });
    }
    if (/\b(?:open|show|menu)\b/.test(low)) return cmd("airplay", { op: "open_menu" });
    return cmd("airplay", { op: "status" });
  }
  if ((x = /^(?:cast|mirror)\s+(?:my\s+)?(?:screen\s+)?(?:to|on)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:in\s+)?(mirror|extend)(?:ed|ing)?(?:\s+mode)?)?$/i.exec(m))) {
    const device = safeName(x[1].replace(/\s+(?:with|using)\s+(?:the\s+)?virtual display$/i, ""));
    if (device) return cmd("airplay", { op: "connect", device, mode: /virtual|extend/.test(low) ? "extend" : "mirror" });
  }

  // Bluetooth
  if (/\bbluetooth\b/.test(low) || (/\b(?:connect|disconnect)\b/.test(low) && /\b(?:airpods|headphones|speaker|keyboard|mouse|trackpad)\b/.test(low))) {
    if (/\bsettings\b/.test(low)) return cmd("bluetooth", { op: "open_settings" });
    if (/\b(?:list|what|which|show)\b.*\bdevices\b|\bpaired\b/.test(low)) return cmd("bluetooth", { op: "list_devices" });
    if ((x = /^(disconnect)\s+(?:my\s+|the\s+)?(.+?)(?:\s+(?:from|over)\s+bluetooth)?$/i.exec(m)) || (x = /^(connect)\s+(?:to\s+)?(?:my\s+|the\s+)?(.+?)(?:\s+(?:with|over|via|through)\s+bluetooth)?$/i.exec(m))) {
      const device = safeName(x[2]); if (device) return cmd("bluetooth", { op: x[1].toLowerCase(), device });
    }
    if (/\b(?:turn|switch)\s+bluetooth\s+off\b|\bdisable bluetooth\b|\bbluetooth off\b/.test(low)) return cmd("bluetooth", { op: "off" });
    if (/\b(?:turn|switch)\s+bluetooth\s+on\b|\benable bluetooth\b|\bbluetooth on\b/.test(low)) return cmd("bluetooth", { op: "on" });
    if (/\btoggle\s+bluetooth\b/.test(low)) return cmd("bluetooth", { op: "toggle" });
    return cmd("bluetooth", { op: "status" });
  }

  // Wi-Fi
  if (/\bwi-?fi\b/.test(low)) {
    if (/settings/.test(low)) return cmd("wifi", { op: "open_settings" });
    if (/\b(?:turn|switch)\s+(?:the\s+)?wi-?fi\s+off\b|\bwi-?fi off\b|\bdisable wi-?fi\b/.test(low)) return cmd("wifi", { op: "off" });
    if (/\b(?:turn|switch)\s+(?:the\s+)?wi-?fi\s+on\b|\bwi-?fi on\b|\benable wi-?fi\b/.test(low)) return cmd("wifi", { op: "on" });
    return cmd("wifi", { op: "status" });
  }

  // Appearance
  if (/\bdark mode\b|\blight mode\b/.test(low)) {
    if (/\b(?:is|status)\b/.test(low)) return cmd("appearance", { feature: "dark_mode", value: "status" });
    if (/\btoggle\b/.test(low)) return cmd("appearance", { feature: "dark_mode", value: "toggle" });
    if (/\blight mode\b/.test(low) && !/\bdark mode\b/.test(low)) return cmd("appearance", { feature: "dark_mode", value: "off" });
    if (/\b(?:off|disable)\b/.test(low)) return cmd("appearance", { feature: "dark_mode", value: "off" });
    return cmd("appearance", { feature: "dark_mode", value: "on" });
  }
  if (/\bbrightness\b/.test(low)) {
    if (/\b(?:up|increase|raise|brighter|higher)\b/.test(low)) return cmd("appearance", { feature: "brightness", value: "up" });
    if (/\b(?:down|decrease|lower|dim|dimmer)\b/.test(low)) return cmd("appearance", { feature: "brightness", value: "down" });
    return cmd("appearance", { feature: "brightness", value: "status" });
  }
  if (/\bnight shift\b|\btrue tone\b/.test(low)) return cmd("appearance", { feature: "night_shift", value: "open" });

  // Focus
  if (/\b(?:focus mode|do not disturb|focus)\b/.test(low) && !/settings/.test(low)) {
    if ((x = /\b(?:turn on|start|enable|run|toggle)\s+(?:the\s+)?(.+?)\s+(?:focus|shortcut)$/i.exec(m))) {
      const name = safeName(x[1]); if (name) return cmd("focus", { op: "run_shortcut", name });
    }
    if ((x = /\b(?:turn on|start|enable|toggle)\s+(?:do not disturb|focus(?: mode)?)$/i.exec(m))) return cmd("focus", { op: "run_shortcut", name: "Do Not Disturb" });
    if (/\b(?:menu|open|show)\b/.test(low)) return cmd("focus", { op: "open_menu" });
    return cmd("focus", { op: "status" });
  }

  // Battery / power
  if (/\bkeep (?:my |the )?(?:mac|macbook|computer|screen|laptop) awake\b|\bcaffeinate\b|\bprevent sleep\b/.test(low)) {
    return cmd("battery", { op: "keep_awake", value: /\b(?:off|stop|disable|let .* sleep)\b/.test(low) ? "off" : "on" });
  }
  if (/\bstop keeping .* awake\b/.test(low)) return cmd("battery", { op: "keep_awake", value: "off" });
  if (/\bsleep (?:the |my )?(?:display|screen)\b|\bturn off (?:the |my )?(?:display|screen)\b/.test(low)) return cmd("battery", { op: "sleep_display" });
  if (/\bbattery\b/.test(low) && !/settings/.test(low) && /\b(?:battery|charge|charging|percent|level|power)\b/.test(low)) return cmd("battery", { op: "status" });

  // Shortcuts
  if (/\bshortcuts?\b/.test(low)) {
    if (/\b(?:list|what|which|show)\b/.test(low)) return cmd("shortcuts", { op: "list" });
    if ((x = /^run\s+(?:the\s+|my\s+)?(.+?)\s+shortcut$/i.exec(m)) || (x = /^run\s+(?:the\s+|my\s+)?shortcut\s+(.+)$/i.exec(m))) {
      const name = safeName(x[1]); if (name) return cmd("shortcuts", { op: "run", name });
    }
  }

  // Media
  if (/^(?:next|skip)(?:\s+(?:song|track))?$|\b(?:next|skip)\s+(?:song|track)\b/.test(low)) return cmd("media", { op: "next" });
  if (/^(?:previous|prev|back)(?:\s+(?:song|track))?$|\b(?:previous|prev)\s+(?:song|track)\b/.test(low)) return cmd("media", { op: "previous" });
  if (/\b(?:what(?:'s| is) playing|media status|audio status)\b/.test(low)) return cmd("media", { op: "status" });

  // System info
  if (/\b(?:system info|system information|mac info|about (?:this|my) mac)\b/.test(low)) return cmd("system_info", { op: "summary" });
  if (/\b(?:macos|mac os|os) version\b|\bwhat version of macos\b/.test(low)) return cmd("system_info", { op: "version" });
  if (/\b(?:frontmost|active|current) app\b|\bwhat app is (?:open|active|in front)\b/.test(low)) return cmd("system_info", { op: "frontmost" });
  if (/\b(?:memory|disk|storage) (?:usage|summary|space)\b|\bhow much (?:memory|disk|storage)\b/.test(low)) return cmd("system_info", { op: "memory" });

  // Settings panes by name
  if ((x = /^(?:open|show|go to|launch)\s+(?:the\s+|my\s+)?(?:system\s+)?(.+?)\s+settings$/i.exec(m)) || (x = /^(?:open|show|go to)\s+system settings(?:\s+(.+))?$/i.exec(m))) {
    const key = String(x[1] || "general").toLowerCase().trim();
    const pane = PANE_WORDS[key] || (SETTINGS_PANES[key.replace(/\s+/g, "_")] ? key.replace(/\s+/g, "_") : null);
    if (pane === "nearby_devices") return cmd("nearby_devices", { op: "open" });
    if (pane) return cmd("settings", { pane });
    return null;
  }
  return null;
}

/** Strict validation of an extended command's args. Returns sanitized args or null. */
export function validateMacArgs(action, args = {}) {
  const a = args && typeof args === "object" ? args : {};
  const op = String(a.op || "");
  const oneOf = (list, v) => list.includes(v);
  for (const v of Object.values(a)) if (typeof v === "string" && DANGEROUS.test(v)) return null;
  switch (action) {
    case "virtual_display": case "airplay": case "bluetooth": case "nearby_devices": case "iphone_mirroring":
    case "wifi": case "focus": case "battery": case "shortcuts": case "media": case "system_info": {
      if (!oneOf(MAC_OPS[action], op)) return null;
      const out = { op };
      if (a.device != null && a.device !== "") { const d = safeName(a.device); if (!d) return null; out.device = d; }
      if (action === "airplay" && op === "connect" && !out.device) return null;
      if (action === "bluetooth" && (op === "connect" || op === "disconnect") && !out.device) return null;
      if (a.name != null && a.name !== "") { const n = safeName(a.name); if (!n) return null; out.name = n; }
      if ((action === "shortcuts" && op === "run") || (action === "focus" && op === "run_shortcut")) { if (!out.name) return null; }
      if (action === "airplay") out.mode = a.mode === "extend" ? "extend" : "mirror";
      if (action === "battery" && op === "keep_awake") out.value = a.value === "off" ? "off" : "on";
      if (action === "iphone_mirroring") out.background = a.background === true || a.background === "true";
      return out;
    }
    case "appearance": {
      const f = String(a.feature || ""); const v = String(a.value || "");
      if (f === "dark_mode" && oneOf(["on", "off", "toggle", "status"], v)) return { feature: f, value: v };
      if (f === "brightness" && oneOf(["up", "down", "status"], v)) return { feature: f, value: v };
      if (f === "night_shift") return { feature: f, value: "open" };
      return null;
    }
    case "settings": return SETTINGS_PANES[a.pane] ? { pane: a.pane } : null;
    case "move_window_to_display": { const app = safeName(a.app); return app && oneOf(["virtual", "main"], a.display) ? { app, display: a.display } : null; }
    case "slide_window_to_main": case "list_windows": {
      if (action === "list_windows") return {};
      const app = safeName(a.app); return app ? { app } : null;
    }
    case "tile_window": { const app = safeName(a.app); return app && oneOf(MAC_OPS.tile_window, a.position) ? { app, position: a.position } : null; }
    default: return null;
  }
}

const OUTPUT_ACTIONS = new Set([...MAC_ACTIONS]);
export function isOutputAction(action) { return OUTPUT_ACTIONS.has(action); }

export function describeMacAction(cmd) {
  const a = cmd.args || {};
  const label = {
    virtual_display: "virtual display", airplay: "AirPlay", bluetooth: "Bluetooth", nearby_devices: "Control Nearby Devices",
    iphone_mirroring: "iPhone Mirroring", wifi: "Wi-Fi", appearance: "display", focus: "Focus", settings: "Settings",
    battery: "battery", shortcuts: "Shortcuts", media: "media", system_info: "system info",
    move_window_to_display: "window move", slide_window_to_main: "window move", list_windows: "window list", tile_window: "window tile",
  }[cmd.action] || cmd.action;
  return `Done (${label}${a.op ? ": " + a.op : ""}) on your Mac.`;
}
