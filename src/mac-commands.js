/** Extended, strictly allowlisted Mac controls: parsing, multi-step chaining, validation, and replies. */

export const MAC_ACTIONS = [
  "virtual_display", "move_window_to_display", "slide_window_to_main", "list_windows", "tile_window",
  "airplay", "bluetooth", "nearby_devices", "iphone_mirroring", "wifi", "appearance", "focus",
  "settings", "battery", "shortcuts", "media", "system_info", "messages",
];

export const MAC_OPS = {
  virtual_display: ["status", "create", "destroy", "list_displays"],
  airplay: ["status", "open_menu", "list_devices", "connect", "disconnect", "audio", "announce"],
  bluetooth: ["status", "list_devices", "on", "off", "toggle", "connect", "disconnect", "open_settings", "announce"],
  nearby_devices: ["open", "status", "guide"],
  iphone_mirroring: ["open", "status", "move_to_virtual_display", "slide_to_main", "close", "open_settings"],
  wifi: ["status", "on", "off", "list_networks", "connect", "ip_info", "open_settings"],
  focus: ["status", "open_menu", "run_shortcut"],
  battery: ["status", "keep_awake", "sleep_display"],
  shortcuts: ["list", "run"],
  media: ["play_pause", "next", "previous", "status"],
  system_info: ["summary", "version", "frontmost", "apps", "displays", "memory"],
  messages: ["open", "draft", "send"],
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

const RECIPIENT_RE = /^[\p{L}\p{N}+][\p{L}\p{N} ._+'’()@\-]{0,79}$/u;
export function safeRecipient(raw) {
  const s = String(raw || "").trim().replace(/^(?:to|my)\s+/i, "").replace(/[.!?]+$/, "").trim();
  return s && RECIPIENT_RE.test(s) && !/[;`|&<>]|\$\(/.test(s) ? s : null;
}

export function safeSpokenText(raw) {
  let s = String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  s = s.replace(/^["“']+|["”']+$/g, "").trim();
  if (!s) return null;
  if (s.length > 200) return null;
  s = s.replace(/[\x60;|&<>$\\]/g, " ").replace(/\s+/g, " ").trim();
  return s || null;
}

const RETURN_TAIL_RE = /(?:\s*,)?\s*(?:(?:and|then)\s+)?(?:come\s+back|go\s+back|switch\s+back|head\s+back|jump\s+back|return)(?:\s+(?:back\s+)?(?:to|onto)\s+(?:my\s+|the\s+)?(?:laptop|macbook|mac|computer|main\s+speakers?|speakers?))?\s*[.!?]*$/i;

function cleanDeviceTail(raw) {
  return String(raw || "")
    .replace(RETURN_TAIL_RE, "")
    .replace(/\s+(?:over|via|through|using|with)\s+(?:bluetooth|airplay|wi-?fi)$/i, "")
    .replace(/(\btv)\s+speakers?$/i, "$1")
    .replace(/[.!?,]+$/, "")
    .trim();
}

/** Parse "say/announce <phrase> on <device> [and come back]" and "jump to <device>, say <phrase>, and come back". */
export function parseAnnounceCommand(raw) {
  const m = stripLead(raw).trim();
  const low = m.toLowerCase();
  if (!/\b(?:say|speak|announce|play)\b/.test(low)) return null;
  const isBt = /\bbluetooth\b/.test(low);
  const action = isBt ? "bluetooth" : "airplay";
  let phrase = null, device = null, x;
  const ret = "(?:\\s*,?\\s*(?:(?:and|then)\\s+)?(?:come\\s+back|go\\s+back|switch\\s+back|return)\\b.*)?";
  if ((x = new RegExp("^(?:jump|switch|go|hop)\\s+(?:to|onto|on)\\s+(?:the\\s+|my\\s+)?(.+?)\\s*,\\s*(?:and\\s+)?(?:say|speak|announce|play)\\s+(.+?)" + ret + "$", "i").exec(m))) {
    device = x[1]; phrase = x[2];
  } else if ((x = new RegExp("^(?:say|speak|announce|play)\\s+(?:the\\s+phrase\\s+)?(.+?)\\s+(?:on|through|via|over|out\\s+of)\\s+(?:the\\s+|my\\s+)?(.+?)" + ret + "$", "i").exec(m))) {
    phrase = x[1]; device = x[2];
  } else if ((x = new RegExp("^announce\\s+(?:on|to|through)\\s+(?:the\\s+|my\\s+)?(.+?)" + ret + "$", "i").exec(m))) {
    device = x[1]; phrase = "JJ here";
  } else return null;
  const targeted = /\b(?:speakers?|homepod|tv|airplay|bluetooth|apple\s*tv|soundbar)\b/.test(low) || RETURN_TAIL_RE.test(m) || /^announce\b/.test(low);
  if (!targeted) return null;
  phrase = String(phrase).replace(/\s*,?\s*(?:(?:and|then)\s+)?(?:come\s+back|go\s+back|switch\s+back|return)\b.*$/i, "").trim();
  if (/^(?:it|that|this)$/i.test(phrase) || !phrase) phrase = "JJ here";
  const text = safeSpokenText(phrase);
  const dev = safeName(cleanDeviceTail(device));
  if (!text || !dev) return null;
  if (/^(?:laptop|macbook|mac|computer)$/i.test(dev)) return null;
  return { action, args: { op: "announce", device: dev, text } };
}

const SSID_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._+'’()\-]{0,63}$/u;
export function safeSsid(raw) {
  const s = String(raw || "").trim().replace(/^["“]|["”]$/g, "").replace(/[.!?]+$/, "").trim();
  return s && SSID_RE.test(s) && !/[;`|&<>]|\$\(/.test(s) ? s : null;
}

export function safeMessageBody(raw) {
  const s = String(raw || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500);
  if (!s) return null;
  if (/[;`|]|\$\(|\brm\s+-|\bsudo\b/.test(s)) return null;
  return s;
}

const DANGEROUS = /\brm\s|\brmdir\b|\bunlink\b|\bsudo\b|\bmkfs\b|\bdd\s+if=|\bcurl\b.*(-o|-O|--output)|\bwget\b|[;&|`$><]|\$\(/;
const BODY_DANGEROUS = /\brm\s+-|\brmdir\b|\bsudo\b|[;`|]|\$\(/;

const EXPLICIT_DRAFT_OR_SEND =
  /^(?:draft|compose|write)\s+(?:a\s+|an\s+)?(?:i?message|text|sms)\b|\b(?:and\s+(?:then\s+)?)?(?:click|hit|press)\s+send\b|^send\s+(?:that|the)\s+(?:message|text|draft)\b/i;

/** Requests that would delete, download, or send unasked: blocked before reaching the helper. */
export function detectGuardedRequest(message) {
  const raw = String(message || "").trim();
  const low = raw.toLowerCase();
  if (/\b(?:delete|remove|erase|trash|uninstall|wipe|empty)\b.*\b(?:files?|folders?|directory|directories|apps?|applications?|documents?|downloads?|photos?|trash|desktop|disk)\b/.test(low)
    || /^(?:please\s+)?(?:delete|remove|trash|uninstall)\b/.test(low) || /\b(?:rm -rf|rmdir|unlink)\b/.test(low)) return "delete";
  if (/\b(?:download|save)\b.*\b(?:file|installer|\.dmg|\.pkg|\.zip|\.stl|from the internet|from tinkercad)\b|\bdownload\s+(?!helper)\S+/.test(low) && !/download helper/.test(low)) return "download";
  if (EXPLICIT_DRAFT_OR_SEND.test(stripLead(raw))) {
    return null;
  }
  if (/\b(?:send|text|imessage|email|reply to)\b.*\b(?:message|text|email|him|her|them|mom|dad|[A-Z][a-z]+)\b/i.test(raw) && /\b(?:send|text|email)\b/.test(low) && !/\bnotification\b/.test(low)) return "send";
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

const VIRT_RE = /(?:virtual|fake|hidden|invisible)\s+(?:display|screen)/i;

export function stripLead(message) {
  let s = String(message || "").trim();
  const leadRe = /^(?:(?:uh|um|erm|er|like|yo|so|well)[,\s]+|(?:hey|ok|okay)\s+(?:jj|jarvis)[,:]?\s*|(?:jj|jarvis)[,:]\s*|(?:jj|jarvis)\s+(?=(?:please\s+)?(?:open|launch|start|close|quit|exit|shut|pull|bring|show|go|turn|set|mute|unmute|lock|take|list|move|slide|put|create|draft|make|search|full|exit|play|pause|what|which)\b)|(?:please|can you|could you|would you|go ahead and|just|now)\s+)/i;
  for (let i = 0; i < 8; i++) {
    const next = s.replace(leadRe, "").trim();
    if (next === s) break;
    s = next;
  }
  const tailRe = /[,\s]+(?:please|for me|now|real quick|for a second|thanks|thank you)\s*[.!?]*$/i;
  for (let i = 0; i < 4; i++) {
    const next = s.replace(tailRe, "").trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/** Parse a Messages draft / explicit send command (may return 1 or 2 commands). */
export function parseMessagesCommands(raw, ctx = null) {
  const m = stripLead(raw);
  const low = m.toLowerCase().replace(/[.!?]+$/, "");
  let x;

  // Multi-turn draft revision: "actually change it to ...", "change the message to ...", "make it say ..."
  if (ctx?.lastDraftTo && (x = /^(?:actually\s+)?(?:change|update|edit|revise)\s+(?:it|the\s+(?:message|text|draft))\s+to\s+(.+)$/i.exec(m)
    || /^(?:actually\s+)?make\s+(?:it|the\s+(?:message|text|draft))\s+say\s+(.+)$/i.exec(m))) {
    let bodyRaw = x[1].trim();
    let alsoSend = false;
    const sendTail = /[,\s]+(?:and\s+)?(?:then\s+)?(?:click|hit|press)\s+send\s*[.!?]*$/i;
    if (sendTail.test(bodyRaw)) { alsoSend = true; bodyRaw = bodyRaw.replace(sendTail, "").trim(); }
    if ((bodyRaw.startsWith('"') && bodyRaw.endsWith('"')) || (bodyRaw.startsWith("“") && bodyRaw.endsWith("”"))) bodyRaw = bodyRaw.slice(1, -1).trim();
    const body = safeMessageBody(bodyRaw);
    if (!body) return null;
    const steps = [{ action: "messages", args: { op: "draft", to: ctx.lastDraftTo, body } }];
    if (alsoSend) steps.push({ action: "messages", args: { op: "send", explicit_send: true } });
    return steps;
  }

  // Explicit follow-up: "click send", "send that message", "send the draft"
  if (/^(?:click|hit|press)\s+send$|^send\s+(?:that|the)\s+(?:message|text|draft)$|^send\s+it$/.test(low)) {
    return [{ action: "messages", args: { op: "send", explicit_send: true } }];
  }

  // "draft/write/compose a message/text/iMessage to <recipient> saying <body> [and [then] click send]"
  if ((x = /^(?:draft|compose|write)\s+(?:a\s+|an\s+)?(?:i?message|text(?:\s+message)?|sms)\s+to\s+(.+?)\s+(?:saying|that says|with|:)\s+(.+)$/i.exec(m))) {
    const to = safeRecipient(x[1]);
    let bodyRaw = x[2].trim();
    let alsoSend = false;
    const sendTail = /[,\s]+(?:and\s+)?(?:then\s+)?(?:click|hit|press)\s+send\s*[.!?]*$/i;
    if (sendTail.test(bodyRaw)) {
      alsoSend = true;
      bodyRaw = bodyRaw.replace(sendTail, "").trim();
    }
    if ((bodyRaw.startsWith('"') && bodyRaw.endsWith('"')) || (bodyRaw.startsWith("“") && bodyRaw.endsWith("”"))) {
      bodyRaw = bodyRaw.slice(1, -1).trim();
    }
    const body = safeMessageBody(bodyRaw);
    if (!to || !body) return null;
    const steps = [{ action: "messages", args: { op: "draft", to, body } }];
    if (alsoSend) steps.push({ action: "messages", args: { op: "send", explicit_send: true } });
    return steps;
  }

  return null;
}

/** Parse extended single Mac command. Returns {action,args} or null. */
export function parseMacCommand(message, ctx = null) {
  const m = stripLead(message);
  const low = m.toLowerCase().replace(/[.!?]+$/, "");
  let x;
  const cmd = (action, args = {}) => ({ action, args });

  // Messages draft / explicit send
  const msgCmds = parseMessagesCommands(m, ctx);
  if (msgCmds && msgCmds.length === 1) return msgCmds[0];

  // Multi-turn pronoun follow-ups ("slide it over", "tile it left", "disconnect it", "turn it off")
  if (ctx) {
    if (ctx.lastApp) {
      if (/^(?:now\s+)?(?:slide|move|bring)\s+it\s+(?:back\s+)?(?:over\s*)?(?:(?:to|onto)\s+(?:the\s+|my\s+)?(?:main|laptop)(?:\s+(?:display|screen))?)?$/.test(low)) {
        return cmd("slide_window_to_main", { app: ctx.lastApp });
      }
      if ((x = /^(?:now\s+)?tile\s+it\s+(?:to\s+the\s+|on\s+the\s+)?(left|right)$/.exec(low))) {
        return cmd("tile_window", { app: ctx.lastApp, position: x[1] });
      }
      if (/^(?:now\s+)?maximize\s+it$/.test(low)) {
        return cmd("tile_window", { app: ctx.lastApp, position: "maximize" });
      }
      if (/^(?:now\s+)?(?:move|send|put)\s+it\s+(?:to|onto|on)\s+(?:the\s+)?(?:virtual|hidden|fake|invisible|background)\s+(?:display|screen)$/.test(low)) {
        return cmd("move_window_to_display", { app: ctx.lastApp, display: "virtual" });
      }
    }
    if (/^(?:now\s+)?disconnect\s+it$/.test(low)) {
      if (ctx.lastAction === "airplay" && ctx.lastAirPlayDevice) return cmd("airplay", { op: "disconnect" });
      if (ctx.lastBluetoothDevice) return cmd("bluetooth", { op: "disconnect", device: ctx.lastBluetoothDevice });
      if (ctx.lastAirPlayDevice) return cmd("airplay", { op: "disconnect" });
    }
    if ((x = /^(?:now\s+)?turn\s+it\s+(on|off)$/.exec(low))) {
      const want = x[1];
      if (ctx.lastToggle === "bluetooth") return cmd("bluetooth", { op: want });
      if (ctx.lastToggle === "wifi") return cmd("wifi", { op: want });
      if (ctx.lastToggle === "dark_mode") return cmd("appearance", { feature: "dark_mode", value: want });
      if (ctx.lastToggle === "virtual_display") return cmd("virtual_display", { op: want === "on" ? "create" : "destroy" });
    }
  }

  // iPhone Mirroring
  if (/iphone mirror(?:ing)?/.test(low) && !/settings/.test(low)) {
    if (/\b(?:close|quit|exit|stop)\b/.test(low)) return cmd("iphone_mirroring", { op: "close" });
    if (/\b(?:slide|move|bring|put)\b.*\b(?:main|laptop|my)\s+(?:screen|display)\b|\bslide\b.*\bover\b|\bbring\b.*\bfront\b/.test(low)) return cmd("iphone_mirroring", { op: "slide_to_main" });
    if (/\b(?:move|put|send)\b.*\b(?:virtual|hidden|fake|invisible|background)\b/.test(low)) return cmd("iphone_mirroring", { op: "move_to_virtual_display" });
    if (/\b(?:status|is|running|which display|where)\b/.test(low) && !/\b(?:open|launch|start)\b/.test(low)) return cmd("iphone_mirroring", { op: "status" });
    if (/\b(?:open|launch|start|show|mirror)\b/.test(low)) return cmd("iphone_mirroring", { op: "open", background: /\b(?:background|virtual|hidden|fake|invisible)\b/.test(low) });
  }
  if (/iphone mirror(?:ing)?/.test(low) && /settings/.test(low)) return cmd("iphone_mirroring", { op: "open_settings" });

  // Nearby devices
  if (/\b(?:control )?nearby devices\b/.test(low)) {
    if (/\b(?:status|guide|permission|how)\b/.test(low)) return cmd("nearby_devices", { op: "guide" });
    return cmd("nearby_devices", { op: "open" });
  }

  // Window movement & tiling (checked before generic virtual display status)
  if (/^(?:list|show|what) (?:the |my )?(?:open )?windows\b/.test(low)) return cmd("list_windows");
  if (/^(?:list|show|what) (?:the |my )?(?:connected )?displays\b/.test(low)) return cmd("virtual_display", { op: "list_displays" });
  if ((x = /^(?:move|send|put)\s+(.+?)(?:'s)?\s+(?:window\s+)?(?:to|onto|on)\s+(?:the\s+)?(?:virtual|hidden|fake|invisible|background)\s+(?:display|screen)$/i.exec(m))) {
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

  // Virtual / invisible display lifecycle
  if (VIRT_RE.test(low) && !/^(?:open|launch|start|pull up)\s+.+\s+(?:on|onto|in|to)\s+(?:the\s+)?(?:virtual|fake|hidden|invisible)\s+(?:display|screen)\b/.test(low)) {
    if (/\b(?:close|destroy|remove|stop|turn off|disable)\b/.test(low)) return cmd("virtual_display", { op: "destroy" });
    if (/\b(?:create|start|make|enable|turn on|set up|open)\b/.test(low)) return cmd("virtual_display", { op: "create" });
    if (/\blist\b/.test(low)) return cmd("virtual_display", { op: "list_displays" });
    return cmd("virtual_display", { op: "status" });
  }

  // AirPlay discovery
  if (/\bairplay\b/.test(low) && /\b(?:list|find|discover|scan|search|what|which|show|available|nearby)\b/.test(low)
      && !/\b(?:disconnect|connect to|mirror)\b/.test(low)
      && (/\b(?:devices?|speakers?|tvs?|receivers?|homepods?)\b/.test(low) || /^(?:discover|find|scan)\s+(?:for\s+)?airplay$/.test(low))) {
    return cmd("airplay", { op: "list_devices" });
  }

  // AirPlay (including AirPlay audio)
  if (/\bairplay\b|\bscreen mirroring\b/.test(low)) {
    if (/\b(?:disconnect|stop|turn off|end)\b/.test(low)) return cmd("airplay", { op: "disconnect" });
    if ((x = /\bairplay\s+audio\s+(?:to|on)\s+(?:the\s+|my\s+)?(.+)$/i.exec(m))
      || (x = /\b(?:switch|set|change|route)\s+(?:the\s+)?airplay\s+audio\s+(?:to|on)\s+(?:the\s+|my\s+)?(.+)$/i.exec(m))) {
      const device = safeName(x[1]);
      if (device) return cmd("airplay", { op: "audio", device });
    }
    if ((x = /\b(?:connect|airplay|mirror|cast)(?:\s+it|\s+that|\s+the\s+screen|\s+my\s+screen)?\s+(?:to|on)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:in\s+)?(mirror|extend)(?:ed|ing)?(?:\s+mode)?)?$/i.exec(m))) {
      const device = safeName(x[1].replace(/\s+(?:with|using)\s+(?:the\s+)?(?:virtual|invisible|hidden|fake)\s+(?:display|screen)$/i, ""));
      if (device && !/^(?:tv|the tv)$/i.test(device)) return cmd("airplay", { op: "connect", device, mode: /virtual|invisible|hidden|extend/.test(low) ? "extend" : "mirror" });
    }
    if (/\b(?:open|show|menu)\b/.test(low)) return cmd("airplay", { op: "open_menu" });
    return cmd("airplay", { op: "status" });
  }
  if ((x = /^(?:cast|mirror)\s+(?:(?:my|the)\s+)?(?:(?:virtual|invisible|hidden|fake)\s+)?(?:screen\s+|display\s+|it\s+)?(?:to|on)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:in\s+)?(mirror|extend)(?:ed|ing)?(?:\s+mode)?)?$/i.exec(m))) {
    const device = safeName(x[1].replace(/\s+(?:with|using)\s+(?:the\s+)?(?:virtual|invisible|hidden|fake)\s+(?:display|screen)$/i, ""));
    if (device) return cmd("airplay", { op: "connect", device, mode: /virtual|invisible|hidden|extend/.test(low) ? "extend" : "mirror" });
  }

  // Bluetooth
  if (/\bbluetooth\b/.test(low) || (/\b(?:connect|disconnect)\b/.test(low) && /\b(?:airpods|headphones|speaker|keyboard|mouse|trackpad|controller|gamepad|dualsense|ipad|jc14)\b/.test(low))) {
    if (/\bsettings\b/.test(low)) return cmd("bluetooth", { op: "open_settings" });
    if (/\b(?:list|what|which|show)\b.*\bdevices\b|\bpaired\b/.test(low)) return cmd("bluetooth", { op: "list_devices" });
    if ((x = /^(disconnect)\s+(?:bluetooth\s+)?(?:(?:from|off)\s+)?(?:my\s+|the\s+)?(.+?)(?:\s+(?:from|over|via)\s+bluetooth)?$/i.exec(m)) || (x = /^(connect)\s+(?:bluetooth\s+)?(?:to\s+)?(?:my\s+|the\s+)?(.+?)(?:\s+(?:with|over|via|through)\s+bluetooth)?$/i.exec(m))) {
      const cleaned = x[2].replace(/^bluetooth\s+(?:to|from)\s+/i, "").trim();
      const device = safeName(cleaned); if (device && !/^bluetooth$/i.test(device)) return cmd("bluetooth", { op: x[1].toLowerCase(), device });
    }
    if (/\b(?:turn|switch)\s+(?:off\s+bluetooth|bluetooth\s+off)\b|\bdisable bluetooth\b|\bbluetooth off\b/.test(low)) return cmd("bluetooth", { op: "off" });
    if (/\b(?:turn|switch)\s+(?:on\s+bluetooth|bluetooth\s+on)\b|\benable bluetooth\b|\bbluetooth on\b/.test(low)) return cmd("bluetooth", { op: "on" });
    if (/\btoggle\s+bluetooth\b/.test(low)) return cmd("bluetooth", { op: "toggle" });
    return cmd("bluetooth", { op: "status" });
  }

  // Wi-Fi (expanded: list_networks, connect, ip_info, on, off, status, open_settings)
  if (/\bwi-?fi\b/.test(low)) {
    if (/settings/.test(low)) return cmd("wifi", { op: "open_settings" });
    if (/\b(?:ip\s*address|local\s*ip|ip\s*info|my\s+wi-?fi\s+ip)\b/.test(low)) return cmd("wifi", { op: "ip_info" });
    if (/\b(?:scan|list|show|nearby|available)\b.*\bnetworks?\b|\bwhat\s+wi-?fi\s+networks?\b/.test(low)) return cmd("wifi", { op: "list_networks" });
    if ((x = /\b(?:connect|join|switch)\s+(?:to\s+)?(?:the\s+)?(?:wi-?fi\s+(?:network\s+)?)?["“]?([^"”]+?)["”]?(?:\s+wi-?fi)?$/i.exec(m)) && !/\b(?:on|off|status|settings)\b/.test(low)) {
      const ssid = safeSsid(x[1].replace(/^(?:wi-?fi\s+)?(?:network\s+)?/i, ""));
      if (ssid) return cmd("wifi", { op: "connect", ssid });
    }
    if (/\b(?:turn|switch)\s+(?:the\s+)?wi-?fi\s+off\b|\b(?:turn|switch)\s+off\s+(?:the\s+)?wi-?fi\b|\bwi-?fi off\b|\bdisable wi-?fi\b/.test(low)) return cmd("wifi", { op: "off" });
    if (/\b(?:turn|switch)\s+(?:the\s+)?wi-?fi\s+on\b|\b(?:turn|switch)\s+on\s+(?:the\s+)?wi-?fi\b|\bwi-?fi on\b|\benable wi-?fi\b/.test(low)) return cmd("wifi", { op: "on" });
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
    if (/\b(?:turn on|start|enable|toggle)\s+(?:do not disturb|focus(?: mode)?)$/i.test(m)) return cmd("focus", { op: "run_shortcut", name: "Do Not Disturb" });
    if (/\b(?:menu|open|show)\b/.test(low)) return cmd("focus", { op: "open_menu" });
    return cmd("focus", { op: "status" });
  }

  // Battery / power
  if (/\bstop keeping .* awake\b/.test(low)) return cmd("battery", { op: "keep_awake", value: "off" });
  if (/\bkeep (?:my |the )?(?:mac|macbook|computer|screen|laptop) awake\b|\bcaffeinate\b|\bprevent sleep\b/.test(low)) {
    return cmd("battery", { op: "keep_awake", value: /\b(?:off|stop|disable|let .* sleep)\b/.test(low) ? "off" : "on" });
  }
  if (/\bsleep (?:the |my )?(?:display|screen)\b|\bput (?:the |my )?(?:display|screen) to sleep\b|\bturn off (?:the |my )?(?:display|screen)\b/.test(low)) return cmd("battery", { op: "sleep_display" });
  if (/\bbattery\b/.test(low) && !/settings/.test(low) && /\b(?:battery|charge|charging|percent|level|power)\b/.test(low)) return cmd("battery", { op: "status" });

  // Shortcuts
  if (/\bshortcuts?\b/.test(low)) {
    if (/\b(?:list|what|which|show)\b/.test(low)) return cmd("shortcuts", { op: "list" });
    if ((x = /^run\s+(?:the\s+|my\s+)?(.+?)\s+shortcut$/i.exec(m)) || (x = /^run\s+(?:the\s+|my\s+)?shortcut\s+(.+)$/i.exec(m))) {
      const name = safeName(x[1]); if (name) return cmd("shortcuts", { op: "run", name });
    }
  }

  // Media
  if (/^(?:next|skip)(?:\s+(?:this\s+|the\s+)?(?:song|track))?$|\b(?:next|skip)\s+(?:this\s+|the\s+)?(?:song|track)\b/.test(low)) return cmd("media", { op: "next" });
  if (/^(?:previous|prev|back)(?:\s+(?:song|track))?$|\b(?:previous|prev)\s+(?:song|track)\b/.test(low)) return cmd("media", { op: "previous" });
  if (/\b(?:what(?:'s| is)?\s+(?:(?:song|track|music)\s+)?(?:is\s+)?playing|media status|audio status)\b/.test(low)) return cmd("media", { op: "status" });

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

/** Expand "open <app/url> on the invisible screen" into [ensure virtual display, open, move to virtual]. */
export function expandVirtualOpen(clause, parseSingleBase) {
  const m = stripLead(clause);
  const re = /^(.+?)\s+(?:on|onto|in|to)\s+(?:the\s+)?(?:virtual|fake|hidden|invisible)\s+(?:display|screen)\s*[.!?]*$/i;
  const match = re.exec(m);
  if (!match) return null;
  const head = match[1].trim();
  if (/^(?:move|send|put|slide)\b/i.test(head)) return null;
  const base = parseSingleBase(head);
  if (!base) return null;
  if (base.action === "open_app") {
    return [
      { action: "virtual_display", args: { op: "create" } },
      base,
      { action: "move_window_to_display", args: { app: base.args.app, display: "virtual" } },
    ];
  }
  if (base.action === "open_url") {
    return [
      { action: "virtual_display", args: { op: "create" } },
      base,
      { action: "move_window_to_display", args: { app: "Safari", display: "virtual" } },
    ];
  }
  return null;
}

const FILLER_CLAUSE = /^(?:work\s+in\s+the\s+background|keep\s+working|wait|do\s+your\s+thing|in\s+the\s+background)$/i;

/** Parse a single or compound multi-step request into an ordered list of safe allowlisted commands. */
export function parseChainedCommands(message, parseSingleBase, ctx = null) {
  const m = stripLead(message);
  if (!m) return [];

  // 1. Guarded request check across the ENTIRE message first (blocks "open Finder and delete my Desktop files").
  const guarded = detectGuardedRequest(m);
  if (guarded) return [{ action: "guarded", args: { kind: guarded } }];

  // 2. Messages draft / draft+click-send (must run before generic "and" splitting so body text isn't split).
  const msgCmds = parseMessagesCommands(m, ctx);
  if (msgCmds) return msgCmds;
  // A draft/send-looking request that failed sanitizing (e.g. backticks) must not split into a bare "click send".
  if (/^(?:draft|compose|write)\s+(?:a\s+|an\s+)?(?:i?message|text|sms)\b/i.test(m)) return [];

  // 2b. Speak-and-return ("jump to Office HomePod, say JJ here, and come back") before comma/"and" splitting.
  const ann = parseAnnounceCommand(m);
  if (ann) return [ann];

  // 3. Try single-step virtual-open expansion ("open Notes on the invisible screen").
  const vSingle = expandVirtualOpen(m, parseSingleBase);
  if (vSingle) return vSingle;

  // 4. Split compound clauses on ", then ", " and then ", " then ", ", and ", " and " (when not inside quotes).
  const parts = m.split(/\s*(?:,\s*then\s+|\s+and\s+then\s+|,\s*and\s+|\s+then\s+|\s+and\s+|,\s+)/i)
    .map((p) => p.trim()).filter(Boolean);

  if (parts.length > 1) {
    const out = [];
    let lastApp = null;
    for (let rawPart of parts) {
      if (FILLER_CLAUSE.test(rawPart)) continue;
      // Resolve "it" to the previously referenced app (e.g. "put Safari on the fake screen, then slide it over")
      if (lastApp && /\bslide\s+it\s+over\b/i.test(rawPart)) {
        rawPart = rawPart.replace(/\bit\b/i, lastApp);
      }
      const vExp = expandVirtualOpen(rawPart, parseSingleBase);
      if (vExp) {
        out.push(...vExp);
        const moved = vExp.find((c) => c.action === "move_window_to_display");
        if (moved) lastApp = moved.args.app;
        continue;
      }
      const single = parseSingleBase(rawPart);
      if (!single) {
        // If a clause failed to parse, don't emit a partial command for a normal English sentence!
        return [];
      }
      if (single.action === "move_window_to_display" && single.args.display === "virtual") {
        // Ensure virtual display exists before moving
        if (!out.some((c) => c.action === "virtual_display" && c.args.op === "create")) {
          out.push({ action: "virtual_display", args: { op: "create" } });
        }
        lastApp = single.args.app;
      }
      if (single.action === "open_app") lastApp = single.args.app;
      if (single.action === "open_url") lastApp = "Safari";
      out.push(single);
    }
    if (out.length > 0 && out.length <= 6) return out;
  }

  // 5. Fallback: single command.
  const one = parseSingleBase(m, ctx);
  return one ? [one] : [];
}

/** Strict validation of an extended command's args. Returns sanitized args or null. */
export function validateMacArgs(action, args = {}) {
  const a = args && typeof args === "object" ? args : {};
  const op = String(a.op || "");
  const oneOf = (list, v) => list.includes(v);
  for (const [k, v] of Object.entries(a)) {
    if (typeof v !== "string") continue;
    if (action === "messages" && k === "body") {
      if (BODY_DANGEROUS.test(v)) return null;
    } else if (DANGEROUS.test(v)) {
      return null;
    }
  }
  switch (action) {
    case "messages": {
      if (!oneOf(MAC_OPS.messages, op)) return null;
      if (op === "open") return { op };
      if (op === "draft") {
        const to = safeRecipient(a.to);
        const body = safeMessageBody(a.body);
        return to && body ? { op, to, body } : null;
      }
      if (op === "send") {
        if (a.explicit_send !== true && a.explicit_send !== "true") return null;
        const out = { op, explicit_send: true };
        if (a.to) { const to = safeRecipient(a.to); if (!to) return null; out.to = to; }
        if (a.body) { const body = safeMessageBody(a.body); if (!body) return null; out.body = body; }
        return out;
      }
      return null;
    }
    case "virtual_display": case "airplay": case "bluetooth": case "nearby_devices": case "iphone_mirroring":
    case "wifi": case "focus": case "battery": case "shortcuts": case "media": case "system_info": {
      if (!oneOf(MAC_OPS[action], op)) return null;
      const out = { op };
      if (a.device != null && a.device !== "") { const d = safeName(a.device); if (!d) return null; out.device = d; }
      if (action === "airplay" && (op === "connect" || op === "audio" || op === "announce") && !out.device) return null;
      if (action === "bluetooth" && (op === "connect" || op === "disconnect" || op === "announce") && !out.device) return null;
      if ((action === "airplay" || action === "bluetooth") && op === "announce") {
        if (a.text == null || a.text === "") out.text = "JJ here";
        else { const t = safeSpokenText(a.text); if (!t) return null; out.text = t; }
      }
      if (a.name != null && a.name !== "") { const n = safeName(a.name); if (!n) return null; out.name = n; }
      if ((action === "shortcuts" && op === "run") || (action === "focus" && op === "run_shortcut")) { if (!out.name) return null; }
      if (action === "wifi" && op === "connect") {
        const ssid = safeSsid(a.ssid);
        if (!ssid) return null;
        out.ssid = ssid;
        if (a.password != null && a.password !== "") {
          if (typeof a.password !== "string" || a.password.length > 100 || /[\u0000-\u001f]/.test(a.password)) return null;
          out.password = a.password;
        }
      }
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
    battery: "battery", shortcuts: "Shortcuts", media: "media", system_info: "system info", messages: "Messages",
    move_window_to_display: "window move", slide_window_to_main: "window move", list_windows: "window list", tile_window: "window tile",
  }[cmd.action] || cmd.action;
  return "Done (" + label + (a.op ? ": " + a.op : "") + ") on your Mac.";
}
