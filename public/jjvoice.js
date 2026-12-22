/* JJ-PA v2.2 shared voice helpers: wake-word phonetic matcher, transcript normalizer,
   false-wake detector, echo-overlap filter, vision trigger detector, fast first-sentence chunk splitter.
   Loaded before app.js in the browser; also runnable under node for tests. */
(function (root) {
  const norm = (t) => String(t || "").toLowerCase().replace(/['’]/g, "").replace(/[.,!?;:"\-]+/g, " ").replace(/\s+/g, " ").trim();

  // Name spellings Chrome/Safari produce for "JJ".
  const NAME = "(?:j ?j|jay ?jay|dj|d ?j|gg|g ?g|jeje|j ?jay|jay ?j|gage|jjj)";
  const PREFIX = "(?:hey|hi|hello|yo|ok|okay|a|eh|hay|hei|aye)";
  const WAKE_AT_START = new RegExp("^(?:" + PREFIX + "\\s+" + NAME + "|" + NAME + ")\\b\\s*(.*)$");

  // Client-side pre-pass mirroring systems/transcript_cleaner.py for clearer voice-to-text accuracy.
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

  function pickBestAlternative(alternatives) {
    const list = Array.isArray(alternatives) ? alternatives : [];
    let bestText = "";
    let bestScore = -1e9;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const raw = typeof item === "string" ? item : String((item && item.transcript) || "");
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const conf = typeof item === "object" && item && typeof item.confidence === "number" && item.confidence > 0
        ? item.confidence
        : Math.max(0.5, 0.9 - i * 0.05);
      const cleaned = cleanTranscript(trimmed);
      const rawHits = (trimmed.match(DOMAIN_HINTS) || []).length;
      const cleanHits = (cleaned.match(DOMAIN_HINTS) || []).length;
      const score = conf + rawHits * 0.14 + cleanHits * 0.06 - i * 0.02;
      if (score > bestScore) { bestScore = score; bestText = cleaned; }
    }
    return bestText;
  }

  function cleanTranscript(text) {
    let out = String(text || "").replace(/\s+/g, " ").trim();
    if (!out) return "";
    for (const [pat, repl] of CLEAN_RULES) out = out.replace(pat, repl);
    return out;
  }

  // Returns {matched, rest} — rest is whatever followed the wake phrase.
  function matchWake(text) {
    const n = norm(cleanTranscript(text));
    if (!n) return { matched: false, rest: "" };
    const m = WAKE_AT_START.exec(n);
    if (!m) return { matched: false, rest: "" };
    return { matched: true, rest: (m[1] || "").trim() };
  }

  // Pick the best alternative: prefer one containing the wake word.
  function matchWakeAny(alternatives) {
    let best = { matched: false, rest: "" };
    for (const a of alternatives || []) {
      const r = matchWake(a);
      if (r.matched) return r;
    }
    return best;
  }

  const FALSE_WAKE_EXACT = /^(?:uh+|um+|hmm+|hm+|ah+|oh+|huh|mhm|yeah|yep|yup|nah|no|nope|okay|ok|wait|hold on|one sec(?:ond)?|never\s*mind|forget it|nothing|sorry|excuse me|bro|dude|man|yo|literally|actually|like|so|well|anyway|whatever|lol|haha)$/i;
  const SIDE_CONVO = /^(?:hey\s+(?:mom|dad|bro|dude|guys?|everyone|man)|hold on\s+(?:a\s+sec|one\s+sec|guys?)|wait\s+(?:a\s+sec|for\s+me|what\s+did\s+you\s+say)|did\s+you\s+(?:just\s+)?hear\s+that|i\s+wasn'?t\s+talking\s+to\s+you|not\s+you(?:\s+jj)?|talking\s+to\s+(?:someone|him|her|them|my))\b/i;

  function isFalseWakeUtterance(text) {
    const n = norm(text);
    if (!n || n.length <= 2) return true;
    if (FALSE_WAKE_EXACT.test(n)) return true;
    if (SIDE_CONVO.test(n)) return true;
    return false;
  }

  const VISION_TRIGGER = /\b(?:look at this|look at that|what is this|what'?s this|what am i holding|what do you see|check my camera|see this|take a look at this|can you see this|show you something|look through (?:the |my )?camera|use (?:the |my )?camera)\b/i;
  function isVisionTrigger(text) {
    return VISION_TRIGGER.test(cleanTranscript(text));
  }

  const words = (t) => norm(t).split(" ").filter(Boolean);
  const BARGE = /\b(stop|wait|hold on|hey jj|hey j j|jj|jay jay|quiet|pause|no no|shut up|enough)\b/;

  /* Classify a transcript heard while JJ is speaking.
     spoken: currentSpokenText + recent spoken tail.
     -> "echo" (ignore), "barge" (interrupt), "none" */
  function classifyEcho(transcript, spoken) {
    const w = words(transcript);
    if (!w.length) return "none";
    const sp = new Set(words(spoken));
    const n = w.join(" ");
    const overlap = w.filter((x) => sp.has(x)).length / w.length;
    const nonOverlap = w.filter((x) => !sp.has(x)).length;
    if (BARGE.test(n)) {
      const bargeWords = (n.match(BARGE) || [""])[0].split(" ").filter(Boolean);
      if (bargeWords.some((x) => !sp.has(x)) || nonOverlap >= 1) return "barge";
    }
    if (overlap >= 0.5) return "echo";
    if (nonOverlap >= 2) return "barge";
    if (w.length === 1 && nonOverlap === 1) return "barge";
    return "none";
  }

  // Remove leading words that are echo of what JJ said; keep the user's new words.
  function stripEcho(transcript, spoken) {
    const sp = new Set(words(spoken));
    const raw = String(transcript || "").trim().split(/\s+/);
    let i = 0;
    while (i < raw.length && sp.has(norm(raw[i]))) i++;
    return raw.slice(i).join(" ").trim();
  }

  /* v2.2 chunk splitter. text = unspoken remainder of the streamed reply.
     first = no chunk has been spoken yet for this reply.
     - First chunk fires immediately on the FIRST complete short sentence (~35-100 chars ending in .!? or newline)
       so TTS begins streaming while Ollama is still generating the rest of the reply.
     - Subsequent chunks wait for a complete sentence >= 65 chars for pause-free continuous speech. */
  function nextChunkEnd(text, first, final) {
    if (final) return text.trim() ? text.length : -1;
    const re = /[.!?]+(?=\s|$)|\n/g;
    const minLen = first ? 30 : 65;
    let m;
    while ((m = re.exec(text))) {
      const end = m.index + m[0].length;
      const slice = text.slice(0, end).trim();
      // Only cut at end-of-string if followed by whitespace or newline (or we have enough text)
      const atBoundary = m[0] === "\n" || end < text.length;
      if (atBoundary && slice.length >= minLen) return end;
    }
    // If first sentence is running long (> 100 chars) without terminal punctuation, break cleanly at a clause (, ; :)
    if (first && text.length >= 100) {
      const cl = /[,;:](?=\s)/g;
      while ((m = cl.exec(text))) {
        const end = m.index + 1;
        if (text.slice(0, end).trim().length >= 45) return end;
      }
    }
    return -1;
  }

  /* True when a heard transcript is substantially JJ's own recently spoken words (echo). */
  function isEchoOfSpoken(transcript, spoken) {
    const w = words(transcript);
    const sp = words(spoken);
    if (!w.length || !sp.length) return false;
    const t = w.join(" ");
    const s = sp.join(" ");
    if (t.length >= 4 && (" " + s + " ").includes(" " + t + " ")) return true;
    const set = new Set(sp);
    const overlap = w.filter((x) => set.has(x)).length / w.length;
    return overlap >= 0.6;
  }

  const api = {
    norm,
    cleanTranscript,
    pickBestAlternative,
    matchWake,
    matchWakeAny,
    isFalseWakeUtterance,
    isVisionTrigger,
    classifyEcho,
    isEchoOfSpoken,
    stripEcho,
    nextChunkEnd,
  };
  root.JJVoice = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
