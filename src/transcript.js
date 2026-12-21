/** JJ-PA v2.2 voice-to-text transcript cleaner (server side; mirrors public/jjvoice.js). */

const CLEAN_RULES = [
  [/\bhey\s+(?:jay[\s-]*jay|j\.?\s*j\.?|dj|d\.?\s*j\.?|gg|g\.?\s*g\.?|jeje)\b/gi, "Hey JJ"],
  [/\b(?:jay[\s-]*jay)\b/gi, "JJ"],
  [/\b(?:grok|grock|rock|crock|brok|gronk|clock|brock)\s+bot\b/gi, "Grok Bot"],
  [/\bgrokbot\b/gi, "Grok Bot"],
  [/\b(?:row\s+blocks?|road\s+blocks?|row\s+box|rob\s+locks?|ro\s+blocks?|rowblocks?|roadblocks?)\b/gi, "Roblox"],
  [/\b(?:face\s+times?|facetimes?)\b/gi, "FaceTime"],
  [/\b(?:i\s+messages?|eye\s+messages?|imessages?)\b/gi, "iMessage"],
  [/\b(?:mess\s+ages|massages|my\s+sages|mess\s+edges)\b/gi, "messages"],
  [/\b(send\s+(?:a\s+)?|text\s+)massage\b/gi, "$1message"],
  [/\b(open|launch|start|check|show|pull\s+up|go\s+to|in|my)\s+message\s+is\b/gi, "$1 messages"],
  [/^message\s+is$/i, "messages"],
  [/\byou\s+tube\b/gi, "YouTube"],
  [/\byoutube\b/gi, "YouTube"],
  [/\b(?:spot\s+a\s+fly|spot\s+if\s+i|spotify)\b/gi, "Spotify"],
  [/\bwhat'?s\s+app\b/gi, "WhatsApp"],
  [/\bmine\s+craft\b/gi, "Minecraft"],
  [/\b(?:wi\s+fi|why\s+fi|wife\s+i)\b/gi, "Wi-Fi"],
  [/\bair\s+play\b/gi, "AirPlay"],
  [/\bblue\s+tooth\b/gi, "Bluetooth"],
  [/\b(?:eye\s+phone|i\s+phone)\b/gi, "iPhone"],
  [/\bshort\s+cuts\b/gi, "shortcuts"],
  [/\bshort\s+cut\b/gi, "shortcut"],
  [/\bbright\s+ness\b/gi, "brightness"],
  [/\b(?:cal\s+cu\s+lator|calc\s+u\s+lator)\b/gi, "Calculator"],
  [/\bscreen\s+shot\b/gi, "screenshot"],
];

export function cleanTranscript(text) {
  let out = String(text || "").replace(/\s+/g, " ").trim();
  if (!out) return "";
  for (const [pat, repl] of CLEAN_RULES) out = out.replace(pat, repl);
  return out;
}

const VISION_TRIGGER = /\b(?:look at this|look at that|what is this|what'?s this|what am i holding|what do you see|check my camera|see this|take a look at this|can you see this|show you something)\b/i;
export function isVisionTrigger(text) {
  return VISION_TRIGGER.test(cleanTranscript(text));
}
