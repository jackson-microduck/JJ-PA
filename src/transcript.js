/** JJ-PA v2.2+ voice-to-text transcript cleaner & alternative scorer (server side; mirrors public/jjvoice.js). */

const CLEAN_RULES = [
  [/\bhey\s+(?:jay[\s-]*jay|j\.\s*j\.|j\.?\s*j\b|dj|d\.\s*j\.|d\.?\s*j\b|gg|g\.\s*g\.|g\.?\s*g\b|jeje)(?=\s|$|[,!?])/gi, "Hey JJ"],
  [/\b(?:jay[\s-]*jay|j\.\s*j\.|j\s+j)(?=\s|$|[,!?])/gi, "JJ"],
  [/\b(?:garvis|jarves|jarviss|jarvas)\b/gi, "J.A.R.V.I.S."],
  [/\b(?:keplar|keppler)\b/gi, "Kepler"],
  [/\b(?:grok|grock|rock|crock|brok|gronk|clock|brock)\s+bot\b/gi, "Grok Bot"],
  [/\bgrokbot\b/gi, "Grok Bot"],
  [/\b(?:row\s+blocks?|road\s+blocks?|row\s+box|rob\s+locks?|ro\s+blocks?|rowblocks?|roadblocks?|rowlocks?)\b/gi, "Roblox"],
  [/\b(?:bamboo|bambu)\s+handy\b/gi, "Bambu Handy"],
  [/\b(?:bamboo\s+studio|bambu\s+studio|bamboo\s+slicer)\b/gi, "Bambu Studio"],
  [/\b(open|launch|start|pull\s+up)\s+(?:bamboo|bambu)(?!\s+(?:studio|handy|slicer))\b/gi, "$1 Bambu Studio"],
  [/\bcap\s+cut\b/gi, "CapCut"],
  [/\bduck\s+duck\s+go\b/gi, "DuckDuckGo"],
  [/\blift\s+off\b/gi, "Liftoff"],
  [/\bquick\s+time\b/gi, "QuickTime"],
  [/\bi\s+movie\b/gi, "iMovie"],
  [/\broblox\s+studio\b/gi, "RobloxStudio"],
  [/\b(?:tinker\s+cad|tinkercad)\b/gi, "Tinkercad"],
  [/\b(?:sa\s+fari|saffari)\b/gi, "Safari"],
  [/\b(?:face\s+times?|facetimes?)\b/gi, "FaceTime"],
  [/\b(?:i\s+messages?|eye\s+messages?|imessages?)\b/gi, "iMessage"],
  [/\b(?:mess\s+ages|massages|my\s+sages|mess\s+edges)\b/gi, "messages"],
  [/\b(open|launch|start|check|show|pull\s+up|go\s+to|in|my)\s+(?:message\s+is|messengers?)\b/gi, "$1 messages"],
  [/\b(send\s+(?:a\s+)?|text\s+|draft\s+(?:a\s+)?)massage\b/gi, "$1message"],
  [/^message\s+is$/i, "messages"],
  [/\byou\s+tube\b/gi, "YouTube"],
  [/\byoutube\b/gi, "YouTube"],
  [/\b(?:spot\s+a\s+fly|spot\s+if\s+i|spotify)\b/gi, "Spotify"],
  [/\bwhat'?s\s+app\b/gi, "WhatsApp"],
  [/\bmine\s+craft\b/gi, "Minecraft"],
  [/\b(?:wi\s+fi|why\s+fi|wife\s+i)\b/gi, "Wi-Fi"],
  [/\bair\s+play\b/gi, "AirPlay"],
  [/\bairplane\s+(it\s+to|that\s+to|to\s+(?:the\s+|my\s+)?(?!mode\b))/gi, "AirPlay $1"],
  [/\bblue\s+tooth\b/gi, "Bluetooth"],
  [/\b(?:eye\s+phone|i\s+phone)\b/gi, "iPhone"],
  [/\bcontrol\s+near\s+by\s+devices\b/gi, "Control Nearby Devices"],
  [/\bnear\s+by\s+devices\b/gi, "Nearby Devices"],
  [/\bshort\s+cuts\b/gi, "shortcuts"],
  [/\bshort\s+cut\b/gi, "shortcut"],
  [/\bbright\s+ness\b/gi, "brightness"],
  [/\b(?:cal\s+cu\s+lator|calc\s+u\s+lator)\b/gi, "Calculator"],
  [/\bscreen\s+shot\b/gi, "screenshot"],
];

const DOMAIN_HINTS = /\b(?:hey jj|jj|jarvis|j\.a\.r\.v\.i\.s\.|kepler|grok bot|messages|imessage|facetime|roblox|bambu studio|tinkercad|youtube|spotify|safari|whatsapp|minecraft|calculator|airplay|bluetooth|wi-fi|iphone mirroring|nearby devices|invisible screen|virtual display|hidden screen|fake screen|dark mode|light mode|shortcuts|screenshot|click send|slide)\b/gi;

export function cleanTranscript(text) {
  let out = String(text || "").replace(/\s+/g, " ").trim();
  if (!out) return "";
  for (const [pat, repl] of CLEAN_RULES) out = out.replace(pat, repl);
  return out;
}

/** Pick the highest-scoring SpeechRecognition alternative using confidence + domain keyword affinity. */
export function pickBestAlternative(alternatives) {
  const list = Array.isArray(alternatives) ? alternatives : [];
  let bestText = "";
  let bestScore = -1e9;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const raw = typeof item === "string" ? item : String(item?.transcript || "");
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const conf = typeof item === "object" && typeof item?.confidence === "number" && item.confidence > 0
      ? item.confidence
      : Math.max(0.5, 0.9 - i * 0.05);
    const cleaned = cleanTranscript(trimmed);
    const rawHits = (trimmed.match(DOMAIN_HINTS) || []).length;
    const cleanHits = (cleaned.match(DOMAIN_HINTS) || []).length;
    // Slight preference for alternatives that already match domain terms cleanly without needing heavy repair
    const score = conf + rawHits * 0.14 + cleanHits * 0.06 - i * 0.02;
    if (score > bestScore) {
      bestScore = score;
      bestText = cleaned;
    }
  }
  return bestText;
}

const VISION_TRIGGER = /\b(?:look at this|look at that|what is this|what'?s this|what am i holding|what do you see|check my camera|see this|take a look at this|can you see this|show you something|look through (?:the |my )?camera|use (?:the |my )?camera)\b/i;
export function isVisionTrigger(text) {
  return VISION_TRIGGER.test(cleanTranscript(text));
}
