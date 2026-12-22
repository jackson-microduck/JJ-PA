/** Production Tinkercad Measurement Parser, Parametric 3D Builder, Ruler Verification Loop & STL Export Store. */

import crypto from "node:crypto";
import { TinkercadWorkspace, parseSTLBounds } from "../training/tinkercad-replica.js";

const r2 = (n) => Math.round(n * 1000) / 1000;

const stlStore = new Map();
const STL_MAX = 64;

export function storeStl(filename, stlText) {
  const id = crypto.randomBytes(6).toString("hex");
  const mime = /\.3mf$/i.test(filename) ? "model/3mf" : "model/stl; charset=utf-8";
  stlStore.set(id, { id, filename, stl: stlText, mime, createdAt: Date.now() });
  if (stlStore.size > STL_MAX) stlStore.delete(stlStore.keys().next().value);
  return id;
}

export function getStoredStl(id) {
  return stlStore.get(String(id || "")) || null;
}

/** Parse a number or fraction ("1 1/2", "3/4", "2.5") + unit ("mm", "cm", "in", "inches", '"') into millimeters. */
export function toMm(numStr, unitStr = "mm") {
  const raw = String(numStr || "").trim();
  let val = NaN;
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(raw);
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(raw);
  if (mixed) val = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  else if (frac) val = Number(frac[1]) / Number(frac[2]);
  else val = Number(raw);
  if (!Number.isFinite(val) || val <= 0) return null;
  const u = String(unitStr || "mm").trim().toLowerCase();
  if (u === "cm" || u === "centimeter" || u === "centimeters") return r2(val * 10);
  if (u === "in" || u === "inch" || u === "inches" || u === '"') return r2(val * 25.4);
  return r2(val);
}

const NUM = "(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?)";
const UNIT = '(?:millimeters?|mm|centimeters?|cm|inches?|inch|in|")';

const DESIGN_TRIGGER = /\b(?:tinkercad|3d\s+(?:model|print|design|part)|make\s+(?:me\s+)?an?|build\s+(?:me\s+)?an?|design\s+(?:me\s+)?an?|create\s+(?:me\s+)?an?)\b.*\b(?:box|block|plate|enclosure|case|tray|cylinder|rod|disc|disk|washer|ring|tube|spacer|bracket|l-bracket|phone\s+stand|phone\s+case|cable\s+(?:organizer|comb|holder|clip)|drawer\s+pull|cone|sphere|pyramid|wedge|roof|torus|polygon|cube)\b|\b(?:box|block|plate|enclosure|tray|cylinder|washer|ring|tube|spacer|bracket|l-bracket|phone\s+stand|phone\s+case|cable\s+(?:organizer|comb|clip)|drawer\s+pull|cone|sphere)\b.*(?:\b(?:mm|cm|in|inch|inches)\b|\bby\b.*\d)/i;

const EDIT_TRIGGER = /^(?:actually\s+|now\s+)?(?:add\s+(?:\d+|two|three|four|five)\s+(?:compartments?|sections?|dividers?)|add\s+(?:the\s+)?(?:text|label)|engrave|emboss|add\s+(?:a\s+)?key\s*ring|make\s+it|make\s+the\s+(?:walls?|hole|center\s+hole|lid|bottom|floor|slot)|change\s+(?:the\s+)?(?:walls?|wall\s+thickness|hole|center\s+hole|height|width|depth|clearance)|widen\s+(?:the\s+)?hole|scale\s+it|add\s+a\s+(?:lid|\d))/i;


// ---------- Wave 2: spoken number words, fractions & real-world reference sizes ----------
const WORD_NUM = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const WORD_RE = "(?:" + Object.keys(WORD_NUM).sort((a, b) => b.length - a.length).join("|") + ")";
const UNITW = "(?:millimeters?|mm|centimeters?|cm|inch(?:es)?|in\\b)";

function wordsToNum(words) {
  let total = 0;
  for (const w of String(words).toLowerCase().split(/[\s-]+/).filter(Boolean)) {
    if (w === "hundred") total = (total || 1) * 100;
    else if (w === "and") continue;
    else if (WORD_NUM[w] !== undefined) total += WORD_NUM[w];
  }
  return total;
}
const fmt = (n) => String(Math.round(n * 1000) / 1000);

/** Convert spoken measurement phrases to digits ("three and a half inches" -> "3.5 inches"). Leaves counts like "two 5mm holes" alone. */
export function normalizeSpokenMeasurements(input) {
  let s = String(input || "");
  const fracWord = "(?:quarters?|half|halves)";
  // "one and three quarters (inches)" / "two and a quarter"
  s = s.replace(new RegExp("\\b(" + WORD_RE + ")\\s+and\\s+(?:(a|one)\\s+(half|quarter)|three[- ]quarters)\\b", "gi"), (m0, n, _a, frac) => {
    const base = wordsToNum(n);
    const add = /three[- ]quarters/i.test(m0) ? 0.75 : (/half/i.test(frac || "") ? 0.5 : 0.25);
    return fmt(base + add);
  });
  // "half an inch", "a half inch", "quarter inch", "a quarter of an inch", "three quarters of an inch", "three-quarter inch"
  s = s.replace(/\b(?:three[- ]quarters?)\s+(?:of\s+)?(?:an?\s+)?(?=inch)/gi, "0.75 ");
  s = s.replace(/\b(?:a\s+)?half\s+(?:an?\s+)?(?=inch)/gi, "0.5 ");
  s = s.replace(/\b(?:a\s+)?quarter\s+(?:of\s+)?(?:an?\s+)?(?=inch)/gi, "0.25 ");
  // number words directly before a unit: "five millimeters", "ten centimeters", "four inches"
  s = s.replace(new RegExp("\\b(" + WORD_RE + "(?:[- ](?:" + WORD_RE + "|hundred))*)\\s+(?=" + UNITW + ")", "gi"), (_m, w) => fmt(wordsToNum(w)) + " ");
  // number words in "A by B by C" chains (with optional unit at the end)
  const chainWord = "(?:" + WORD_RE + "(?:[- ]" + WORD_RE + ")*)";
  for (let i = 0; i < 3; i++) {
    s = s.replace(new RegExp("\\b" + chainWord + "\\b(?=\\s*(?:by|x|×)\\s*(?:" + chainWord + "|\\d))", "gi"), (m0) => fmt(wordsToNum(m0)));
    s = s.replace(new RegExp("((?:\\d+(?:\\.\\d+)?|" + chainWord + ")\\s*(?:by|x|×)\\s*)(" + chainWord + ")\\b", "gi"), (_m, pre, w) => pre + fmt(wordsToNum(w)));
  }
  return s.replace(/\s+/g, " ").trim();
}

export const FASTENER_SIZES = {
  M2: { clearance: 2.4, counterbore: 4.4, nutFlat: 4.0 },
  M3: { clearance: 3.4, counterbore: 6.5, nutFlat: 5.5 },
  M4: { clearance: 4.5, counterbore: 8.0, nutFlat: 7.0 },
  M5: { clearance: 5.5, counterbore: 9.5, nutFlat: 8.0 },
  M6: { clearance: 6.6, counterbore: 11.0, nutFlat: 10.0 },
  M8: { clearance: 9.0, counterbore: 14.5, nutFlat: 13.0 },
  "1/4-20": { clearance: 6.35, counterbore: 12.7, nutFlat: 11.11 },
};
export const REFERENCE_OBJECTS = {
  "aa battery": { diameter: 14.5, length: 50.5 },
  "aaa battery": { diameter: 10.5, length: 44.5 },
  "18650": { diameter: 18.6, length: 65.2 },
  iphone: { width: 71.6, height: 147.6, thickness: 7.8 },
  macbook: { width: 304.1, depth: 215.0, thickness: 11.3 },
  airpods: { width: 60.6, depth: 45.2, height: 21.7 },
  "sd card": { width: 24, length: 32, thickness: 2.1 },
  "usb-c": { width: 8.34, height: 2.56 },
};

const NEW_KINDS = [
  [/\bbattery\s+(?:holder|tray|box|case|compartment)\b/i, "battery_holder"],
  [/\b(?:desk\s+|desktop\s+)?organi[sz]er\b(?!.*\bcable\b)|\bdrawer\s+divider\b|\bdivided\s+into\b|\bwith\s+\d+\s+(?:compartments?|sections?|dividers?)\b/i, "organizer"],
  [/\bcoaster\b/i, "coaster"],
  [/\bkey\s*chain\b|\bkey\s*tag\b|\bkey\s*fob\b/i, "keychain"],
  [/\bname\s*plate\b|\bname\s*tag\b|\bsign\b|\blabel\s+plate\b/i, "nameplate"],
  [/\bheadphone\s+(?:stand|holder|hanger)\b/i, "headphone_stand"],
  [/\bhook\b|\bwall\s+mount\b/i, "wall_hook"],
  [/\bfunnel\b|\badapter\b/i, "adapter"],
  [/\b(?:gopro|camera)\s+mount\b/i, "camera_mount"],
  [/\b(?:sd\s+card|airpods)\s+(?:holder|case|tray|box|stand)\b|\bholder\s+for\s+(?:an?\s+)?(?:sd\s+card|airpods)/i, "ref_holder"],
  [/\busb[- ]?c\s+(?:port\s+)?(?:cover|cap|plug)\b/i, "port_cover"],
  [/\b(?:iphone|phone)\s+stand\b|\bstand\s+for\s+(?:my\s+|an?\s+)?(?:iphone|phone)\b/i, "phone_stand"],
  [/\b(?:iphone|phone)\s+case\b|\bcase\s+for\s+(?:my\s+|an?\s+)?(?:iphone|phone)\b/i, "phone_case"],
  [/\bcable\s+clip\b|\bclip\s+for\s+(?:a\s+)?cable/i, "cable_clip"],
  [/\bdrawer\s+(?:pull|handle)\b/i, "drawer_pull"],
  [/\b(?:macbook|laptop)\s+(?:stand|riser)\b|\bstand\s+for\s+(?:my\s+|an?\s+)?(?:macbook|laptop)\b/i, "laptop_stand"],
];

function countWord(w) {
  const k = String(w || "").toLowerCase();
  if (/^\d+$/.test(k)) return Number(k);
  return WORD_NUM[k] ?? null;
}

/** Extract Wave 2 features (fasteners, compartments, text, keyring, reference objects, fit type) from the request. */
function extractWave2Features(m, spec) {
  const low = m.toLowerCase();
  let x;
  // Fasteners: M3/M4/M5/M6/M8, quarter-twenty
  if ((x = /\b(?:(two|2|four|4|three|3|one|1)\s+)?(?:(countersunk|counterbored|counter[- ]sunk)\s+)?(m[2-8])\b(?:\s+(?:screw|mounting|clearance))?\s*(holes?|hex\s+nut\s+(?:pockets?|traps?)|nut\s+(?:pockets?|traps?))?/i.exec(m))
      || (x = /\b(?:(two|2|four|4|three|3|one|1)\s+)?(?:(countersunk|counterbored)\s+)?(quarter[- ]twenty|1\/4[- ]20)\b\s*(holes?)?/i.exec(m))) {
    const key = /^m/i.test(x[3]) ? x[3].toUpperCase() : "1/4-20";
    const f = FASTENER_SIZES[key];
    const count = x[1] ? (countWord(x[1]) || 1) : (/\bholes\b/i.test(x[4] || "") ? 2 : 1);
    const hex = /nut/i.test(x[4] || "") || /\bhex\s+nut\s+(?:pocket|trap)/i.test(low);
    spec.fastener = { size: key, count, diameter: f.clearance, countersunk: Boolean(x[2]), hexPocket: hex, nutFlat: f.nutFlat, headDia: f.counterbore };
    if (!spec.screwHoles && !hex) {
      const margin = new RegExp("(\\d+(?:\\.\\d+)?)\\s*(?:mm)?\\s*from\\s+(?:each\\s+)?(?:end|edge|corner)").exec(low);
      spec.screwHoles = { count: count === 1 ? 2 : count, diameter: f.clearance, margin: margin ? Number(margin[1]) : 10, fastener: key };
      if (count === 1) spec.screwHoles.count = 1;
      if (spec.kind === "box" || spec.kind === "plate") spec.kind = "mounting_plate";
    }
  }
  // Compartments
  if ((x = /\b(?:with\s+|into\s+)?(\d+|two|three|four|five|six)\s+(?:compartments?|sections?|dividers?|slots?)\b/i.exec(low)) && spec.kind !== "cable_organizer") {
    const n = countWord(x[1]);
    if (n && n >= 2) { spec.compartments = Math.min(8, n); if (["box", "hollow_box", "organizer"].includes(spec.kind)) spec.kind = "organizer"; }
  } else if ((x = /\bdivided\s+into\s+(\d+|two|three|four|five|six)\b/i.exec(low))) {
    spec.compartments = Math.min(8, countWord(x[1]) || 2);
    spec.kind = "organizer";
  }
  // Text label
  if ((x = /\b(engrav(?:ed|e)|emboss(?:ed)?|text|label(?:l?ed)?|says?|with\s+the\s+(?:name|word))\b[^"'“]*["'“]([^"'”]+)["'”]/i.exec(m))
      || (x = /\b(engrav(?:ed|e)|emboss(?:ed)?)\s+(?:with\s+)?(?:the\s+)?(?:text\s+|word\s+|name\s+)?([A-Z0-9][A-Z0-9 ]{0,20})/.exec(m))) {
    const mode = /engrav/i.test(x[1]) ? "engraved" : "embossed";
    spec.label = { text: x[2].trim().slice(0, 24), mode };
  }
  // Keyring hole
  if (/\bkey\s*(?:ring|chain)\s+hole\b|\bwith\s+(?:a\s+)?(?:key\s*ring|hanging)\s+hole\b/i.test(low) || spec.kind === "keychain") {
    const mm = /\b(\d+(?:\.\d+)?)\s*mm\s+(?:key\s*ring\s+|keychain\s+)?hole/i.exec(low);
    spec.keyringHole = mm ? Number(mm[1]) : (spec.keyringHole || 5);
  }
  // Fit type
  if (/\bpress[- ]fit\b/i.test(low)) spec.fitType = "press";
  else if (/\bslip[- ]fit\b|\bloose[- ]fit\b/i.test(low)) spec.fitType = "slip";
  // Reference objects
  if (/\baaa\s+batter/i.test(low)) spec.reference = "aaa battery";
  else if (/\baa\s+batter/i.test(low)) spec.reference = "aa battery";
  else if (/\b18650\b/i.test(low)) spec.reference = "18650";
  else if (/\biphone\b/i.test(low)) spec.reference = "iphone";
  else if (/\bairpods\b/i.test(low)) spec.reference = "airpods";
  else if (/\bsd\s+card\b/i.test(low)) spec.reference = "sd card";
  else if (/\busb[- ]?c\b/i.test(low)) spec.reference = "usb-c";
  else if (/\bmacbook\b/i.test(low)) spec.reference = "macbook";
  if (spec.reference && spec.kind === "battery_holder") {
    const b = REFERENCE_OBJECTS[spec.reference];
    if (b?.diameter) {
      const wt = spec.wallThickness ?? 2;
      spec.battery = b;
      const explicitDims = /\d\s*(?:mm|cm|in\b|inch|inches|")|\d\s*(?:by|x|×)\s*\d|\b(?:wide|deep|tall)\b/i.test(low.replace(/\b(?:aa|aaa|18650)\b/gi, ""));
      if (!explicitDims) { spec.width = null; spec.depth = null; spec.height = null; }
      spec.width = spec.width ?? r2(b.length + 2 * wt + 1);
      spec.depth = spec.depth ?? r2(b.diameter + 2 * wt + 0.6);
      spec.height = spec.height ?? r2(b.diameter / 2 + wt + 1);
      spec.wallThickness = wt;
    }
  }
  return spec;
}

/** Detect & parse a Tinkercad 3D measurement request or multi-turn edit. Returns spec or null. */
export function parseTinkercadRequest(message, prevSpec = null) {
  const spec0 = parseTinkercadCore(message, prevSpec);
  if (!spec0) {
    // Wave 2 objects that the core trigger doesn't know about ("I need a ...", "give me a ...", "make a custom ...")
    const norm = normalizeSpokenMeasurements(String(message || ""));
    const hit = NEW_KINDS.find(([re]) => re.test(norm));
    const wantsMake = /\b(?:make|build|design|create|need|give\s+me|print|model|tinkercad)\b/i.test(norm);
    if (!hit || !wantsMake) return null;
    const base = parseTinkercadCore(norm.replace(/\b(?:i\s+need|give\s+me|i\s+want|can\s+i\s+get|custom)\b/gi, "make me") + " box", null) || { kind: "box", width: 40, depth: 40, height: 20 };
    const spec = { ...base, kind: hit[1] };
    return finalizeWave2(norm, spec, false);
  }
  if (spec0.__edit) { delete spec0.__edit; return finalizeWave2(normalizeSpokenMeasurements(String(message || "")), spec0, true); }
  return finalizeWave2(normalizeSpokenMeasurements(String(message || "")), spec0, false);
}

function finalizeWave2(norm, spec, isEdit) {
  const low = norm.toLowerCase();
  if (!isEdit) {
    const hit = NEW_KINDS.find(([re]) => re.test(norm));
    if (hit && (spec.kind === "box" || spec.kind === "hollow_box" || hit[1] === "organizer")) spec.kind = hit[1];
  }
  extractWave2Features(norm, spec);
  // Defaults for new kinds
  if (spec.kind === "organizer") {
    spec.wallThickness = spec.wallThickness ?? 2; spec.bottomThickness = spec.bottomThickness ?? spec.wallThickness;
    spec.compartments = spec.compartments ?? 2; spec.hollow = true;
  } else if (spec.kind === "battery_holder") {
    spec.wallThickness = spec.wallThickness ?? 2; spec.bottomThickness = spec.bottomThickness ?? spec.wallThickness; spec.hollow = true;
  } else if (spec.kind === "coaster") {
    if (spec.width === 40 && spec.depth === 40 && spec.height === 20 && !/\d/.test(low.replace(/\b\d+\s*(?:compartments?|sections?)\b/g, ""))) { spec.width = 95; spec.depth = 95; }
    if (!/\b(?:tall|thick|thickness|height)\b/.test(low) && spec.height === 20) spec.height = 4;
    spec.round = /\bround|circle|circular\b/.test(low);
  } else if (spec.kind === "keychain") {
    if (spec.width === 40 && spec.depth === 40) { spec.width = 60; spec.depth = 25; }
    if (spec.height === 20 && !/\b(?:tall|thick|thickness)\b/.test(low)) spec.height = 3;
    spec.keyringHole = spec.keyringHole || 5;
  } else if (spec.kind === "nameplate") {
    if (spec.width === 40 && spec.depth === 40) { spec.width = 80; spec.depth = 25; }
    if (spec.height === 20 && !/\b(?:tall|thick|thickness)\b/.test(low)) spec.height = 3;
  } else if (spec.kind === "headphone_stand" || spec.kind === "wall_hook" || spec.kind === "camera_mount") {
    if (spec.width === 40 && spec.depth === 40 && spec.height === 20) {
      if (spec.kind === "headphone_stand") { spec.width = 80; spec.depth = 100; spec.height = 200; }
      else { spec.width = 30; spec.depth = 40; spec.height = 50; }
    }
    spec.wallThickness = spec.wallThickness ?? 4;
  } else if (spec.kind === "phone_case") {
    const ph = REFERENCE_OBJECTS.iphone;
    spec.wallThickness = spec.wallThickness ?? 2;
    spec.hollow = true;
    if (!/\d/.test(low.replace(/\biphone\b/g, ""))) {
      spec.width = r2(ph.width + 2 * spec.wallThickness + 0.6);
      spec.depth = r2(ph.thickness + 2 * spec.wallThickness + 0.4);
      spec.height = r2(ph.height + 2 * spec.wallThickness + 0.6);
    }
  } else if (spec.kind === "cable_clip") {
    if (!/\d/.test(low)) { spec.width = 18; spec.depth = 12; spec.height = 10; }
    spec.wallThickness = spec.wallThickness ?? 2;
  } else if (spec.kind === "drawer_pull") {
    if (!/\d/.test(low)) { spec.width = 96; spec.depth = 18; spec.height = 22; }
    spec.wallThickness = spec.wallThickness ?? 4;
  } else if (spec.kind === "phone_stand" && spec.reference === "iphone" && !/\d/.test(low)) {
    const ph = REFERENCE_OBJECTS.iphone;
    spec.width = r2(ph.width + 8); spec.depth = r2(ph.thickness + 30); spec.height = r2(ph.height * 0.75);
  } else if (spec.kind === "ref_holder") {
    const ref = REFERENCE_OBJECTS[spec.reference] || REFERENCE_OBJECTS["sd card"];
    spec.wallThickness = spec.wallThickness ?? 2; spec.bottomThickness = spec.bottomThickness ?? 2; spec.hollow = true;
    if (!/\d/.test(low.replace(/\b(?:sd)\b/g, ""))) {
      spec.width = r2(ref.width + 0.6 + 2 * spec.wallThickness);
      spec.depth = r2((ref.length ?? ref.depth) + 0.6 + 2 * spec.wallThickness);
      spec.height = r2((ref.thickness ?? ref.height) + spec.bottomThickness + 3);
    }
  } else if (spec.kind === "laptop_stand") {
    spec.wallThickness = spec.wallThickness ?? 6;
    if (!/\d/.test(low)) { spec.width = 240; spec.depth = 200; spec.height = 80; }
  } else if (spec.kind === "port_cover") {
    const u = REFERENCE_OBJECTS["usb-c"];
    if (!/\d/.test(low.replace(/usb[- ]?c/g, ""))) { spec.width = r2(u.width + 4); spec.depth = r2(u.height + 4); spec.height = 8; }
    spec.usbSlot = { width: r2(u.width + 0.3), depth: r2(u.height + 0.3) };
  } else if (spec.kind === "adapter") {
    spec.wallThickness = spec.wallThickness ?? 2;
  }
  // Multi-turn additions
  if (isEdit) {
    if (/\badd\s+(?:the\s+)?(?:text|label|name)\b/i.test(low) && spec.label) { /* label extracted */ }
  }
  return spec;
}

function parseTinkercadCore(message, prevSpec = null) {
  const m = normalizeSpokenMeasurements(String(message || "").trim())
    .replace(/^(?:hey |ok |okay )?(?:jj|jarvis)[,:]?\s*/i, "")
    .replace(/^(?:please|can you|could you|would you)\s+/i, "")
    .trim();
  const low = m.toLowerCase();

  // 1. Multi-turn edit on an existing design
  if (prevSpec && EDIT_TRIGGER.test(low)) {
    const next = structuredClone(prevSpec);
    let edited = /^(?:actually\s+|now\s+)?(?:add\s+(?:\d+|two|three|four|five)\s+(?:compartments?|sections?|dividers?)|add\s+(?:the\s+)?(?:text|label)|engrave|emboss|add\s+(?:a\s+)?key\s*ring)/i.test(low);
    let x;
    const deltaRe = new RegExp("\\b(" + NUM + ")\\s*(" + UNIT + ")?\\s*(taller|higher|shorter|wider|narrower|deeper|shallower|thicker|thinner)\\b", "i");
    if ((x = deltaRe.exec(m))) {
      const d = toMm(x[1], x[2] || "mm");
      const dir = x[3].toLowerCase();
      if (d) {
        if (dir === "taller" || dir === "higher") next.height = r2(next.height + d);
        else if (dir === "shorter") next.height = r2(Math.max(1, next.height - d));
        else if (dir === "wider") { next.width = r2(next.width + d); if (next.diameter) next.diameter = next.width; }
        else if (dir === "narrower") { next.width = r2(Math.max(2, next.width - d)); if (next.diameter) next.diameter = next.width; }
        else if (dir === "deeper") next.depth = r2(next.depth + d);
        else if (dir === "shallower") next.depth = r2(Math.max(2, next.depth - d));
        else if (dir === "thicker") next.height = r2(next.height + d);
        else if (dir === "thinner") next.height = r2(Math.max(1, next.height - d));
        edited = true;
      }
    }
    const wallRe = new RegExp("\\b(?:walls?|wall\\s+thickness)\\s+(?:to\\s+)?(" + NUM + ")\\s*(" + UNIT + ")?", "i");
    if ((x = wallRe.exec(m))) {
      const w = toMm(x[1], x[2] || "mm");
      if (w) { next.wallThickness = w; next.hollow = true; if (next.kind === "box") next.kind = "hollow_box"; edited = true; }
    }
    const holeRe = new RegExp("\\b(?:(?:widen|change|make)\\s+(?:the\\s+)?(?:center\\s+)?hole\\s+(?:to\\s+)?(" + NUM + ")\\s*(" + UNIT + ")?|add\\s+a\\s+(" + NUM + ")\\s*(" + UNIT + ")?\\s+(?:center\\s+)?hole)", "i");
    if ((x = holeRe.exec(m))) {
      const hd = toMm(x[1] || x[3], x[2] || x[4] || "mm");
      if (hd) { next.centerHole = hd; edited = true; }
    }
    const scaleRe = new RegExp("\\b(?:scale\\s+it\\s+to|make\\s+it)\\s+(" + NUM + ")\\s*(" + UNIT + ")\\s*(wide|tall|high|deep|diameter)?", "i");
    if (!edited && (x = scaleRe.exec(m))) {
      const target = toMm(x[1], x[2] || "mm");
      const axis = (x[3] || "wide").toLowerCase();
      if (target) {
        if (axis === "wide" || axis === "diameter") {
          const factor = /scale/.test(low) ? target / (next.width || 20) : null;
          if (factor) {
            next.width = r2(next.width * factor);
            next.depth = r2(next.depth * factor);
            next.height = r2(next.height * factor);
            if (next.diameter) next.diameter = next.width;
          } else {
            next.width = target;
            if (next.diameter) { next.diameter = target; next.depth = target; }
          }
        } else if (axis === "tall" || axis === "high") next.height = target;
        else if (axis === "deep") next.depth = target;
        edited = true;
      }
    }
    if (/\badd\s+(?:a\s+)?lid\b/i.test(low)) {
      next.lid = true;
      next.hollow = true;
      if (next.kind === "box") next.kind = "hollow_box";
      const clr = new RegExp("(" + NUM + ")\\s*(" + UNIT + ")?\\s*clearance", "i").exec(m);
      next.lidClearance = clr ? (toMm(clr[1], clr[2] || "mm") ?? 0.3) : (next.lidClearance || 0.3);
      edited = true;
    }
    if (edited) { next.__edit = true; return next; }
  }

  if (!DESIGN_TRIGGER.test(m)) return null;

  // 2. Determine design kind
  let kind = "box";
  if (/\bphone\s+stand\b/i.test(low)) kind = "phone_stand";
  else if (/\bphone\s+case\b/i.test(low)) kind = "phone_case";
  else if (/\bcable\s+clip\b/i.test(low)) kind = "cable_clip";
  else if (/\bdrawer\s+(?:pull|handle)\b/i.test(low)) kind = "drawer_pull";
  else if (/\bcable\s+(?:organizer|comb|holder)\b/i.test(low)) kind = "cable_organizer";
  else if (/\bl-?bracket\b/i.test(low)) kind = "l_bracket";
  else if (/\b(?:mounting\s+plate|bracket|plate)\b/i.test(low) && /\b(?:screw|mounting|holes?)\b/i.test(low)) kind = "mounting_plate";
  else if (/\b(?:washer|ring|spacer|tube)\b/i.test(low)) kind = "tube";
  else if (/\b(?:cylinder|rod|disc|disk)\b/i.test(low)) kind = "cylinder";
  else if (/\bsphere\b/i.test(low)) kind = "sphere";
  else if (/\bcone\b/i.test(low)) kind = "cone";
  else if (/\bpyramid\b/i.test(low)) kind = "pyramid";
  else if (/\bcube\b/i.test(low)) kind = "box";
  else if (/\b(?:enclosure|case|tray|hollow\s+box)\b/i.test(low) || /\bwalls?\b|\bwith\s+a\s+lid\b/i.test(low)) kind = "hollow_box";

  const spec = {
    kind,
    width: null, depth: null, height: null, diameter: null,
    wallThickness: null, bottomThickness: null,
    centerHole: null, screwHoles: null,
    lid: /\bwith\s+(?:a\s+)?lid\b|\blid\b/i.test(low),
    lidClearance: null,
    cableSlot: null, slotCount: null,
    hollow: kind === "hollow_box",
  };

  let x;
  const tripleRe = new RegExp("(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:by|x|×)\\s*(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:by|x|×)\\s*(" + NUM + ")\\s*(" + UNIT + ")?", "i");
  if ((x = tripleRe.exec(m))) {
    const defUnit = x[6] || x[4] || x[2] || "mm";
    spec.width = toMm(x[1], x[2] || defUnit);
    spec.depth = toMm(x[3], x[4] || defUnit);
    spec.height = toMm(x[5], x[6] || defUnit);
  } else {
    const pairRe = new RegExp("(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:by|x|×)\\s*(" + NUM + ")\\s*(" + UNIT + ")?", "i");
    if ((x = pairRe.exec(m))) {
      const defUnit = x[4] || x[2] || "mm";
      spec.width = toMm(x[1], x[2] || defUnit);
      spec.depth = toMm(x[3], x[4] || defUnit);
    }
  }

  if (kind === "box" && /\bcube\b/i.test(low) && spec.width == null) {
    const cm = new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:cube)|cube\\s*(?:of\\s*|that\\s+is\\s*|with\\s+)?(?:(" + NUM + ")\\s*(" + UNIT + ")?)|(" + NUM + ")\\s*(" + UNIT + ")?)", "i").exec(m);
    if (cm) {
      const v = cm[1] || cm[3] || cm[5]; const u = cm[2] || cm[4] || cm[6] || "mm";
      const side = toMm(v, u);
      if (side) spec.width = spec.depth = spec.height = side;
    }
  }

  const named = [
    ["width", new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:wide|width|long|length)|(?:width|length)\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?)", "i")],
    ["depth", new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:deep|depth)|depth\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?)", "i")],
    ["height", new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:tall|high|height|thick)(?!\\s*wall)|(?<!wall\\s+)(?:height|thickness)\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?)", "i")],
    ["diameter", new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:outer\\s+)?diameter|(?:outer\\s+)?diameter\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?)", "i")],
  ];
  for (const [field, re] of named) {
    if ((x = re.exec(m))) {
      const v = toMm(x[1] || x[3], x[2] || x[4] || "mm");
      if (v) spec[field] = v;
    }
  }

  const radRe = new RegExp("(?:radius\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?|(" + NUM + ")\\s*(" + UNIT + ")?\\s*radius)", "i");
  if ((x = radRe.exec(m))) {
    const rad = toMm(x[1] || x[3], x[2] || x[4] || "mm");
    if (rad) spec.diameter = r2(rad * 2);
  }

  if (kind === "sphere" && !spec.diameter && !spec.width) {
    const sp = new RegExp("(" + NUM + ")\\s*(" + UNIT + ")\\s*sphere", "i").exec(m);
    if (sp) spec.diameter = toMm(sp[1], sp[2]);
  }

  const wallRe = new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:thick\\s+)?walls?|wall\\s+thickness\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?)", "i");
  if ((x = wallRe.exec(m))) {
    spec.wallThickness = toMm(x[1] || x[3], x[2] || x[4] || "mm");
    if (kind === "box") { spec.kind = "hollow_box"; spec.hollow = true; }
  }

  const botRe = new RegExp("(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:bottom|floor|base)", "i");
  if ((x = botRe.exec(m))) spec.bottomThickness = toMm(x[1], x[2] || "mm");

  const clrRe = new RegExp("(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:clearance|tolerance|gap)", "i");
  if ((x = clrRe.exec(m))) spec.lidClearance = toMm(x[1], x[2] || "mm");

  const screwRe = new RegExp("\\b(two|2|four|4)\\s+(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:screw|mounting)?\\s*holes?(?:\\s+(" + NUM + ")\\s*(" + UNIT + ")?\\s*from\\s+(?:each\\s+)?(?:end|edge|edges|side))?", "i");
  if ((x = screwRe.exec(m))) {
    const count = /four|4/i.test(x[1]) ? 4 : 2;
    const dia = toMm(x[2], x[3] || "mm");
    const margin = x[4] ? toMm(x[4], x[5] || "mm") : 10;
    if (dia) {
      spec.screwHoles = { count, diameter: dia, margin };
      if (spec.kind === "box") spec.kind = "mounting_plate";
    }
  }

  if (!spec.screwHoles) {
    const holeRe = new RegExp("(?:(" + NUM + ")\\s*(" + UNIT + ")?\\s*(?:center\\s+|through\\s+)?(?:hole|bore)|(?:center\\s+hole|inner\\s+diameter|bore)\\s*(?:of\\s*)?(" + NUM + ")\\s*(" + UNIT + ")?)", "i");
    if ((x = holeRe.exec(m))) spec.centerHole = toMm(x[1] || x[3], x[2] || x[4] || "mm");
  }

  const cslotRe = new RegExp("(?:cable\\s+slot\\s+(" + NUM + ")\\s*(" + UNIT + ")?|(" + NUM + ")\\s*(" + UNIT + ")?\\s*cable\\s+slot)", "i");
  if ((x = cslotRe.exec(m))) spec.cableSlot = toMm(x[1] || x[3], x[2] || x[4] || "mm");
  const scountRe = /\b(\d+)\s+(?:cable\s+)?slots?\b/i;
  if ((x = scountRe.exec(m))) spec.slotCount = Math.max(1, Math.min(12, Number(x[1])));

  if (spec.diameter) {
    spec.width = spec.width ?? spec.diameter;
    spec.depth = spec.depth ?? spec.diameter;
  }
  if (spec.kind === "phone_stand") {
    spec.width = spec.width ?? 80; spec.depth = spec.depth ?? 75; spec.height = spec.height ?? 110;
    spec.wallThickness = spec.wallThickness ?? 4;
  } else if (spec.kind === "phone_case") {
    spec.wallThickness = spec.wallThickness ?? 2;
    spec.width = spec.width ?? 76.2; spec.depth = spec.depth ?? 12.2; spec.height = spec.height ?? 152.2;
    spec.hollow = true;
  } else if (spec.kind === "cable_clip") {
    spec.width = spec.width ?? 18; spec.depth = spec.depth ?? 12; spec.height = spec.height ?? 10;
    spec.wallThickness = spec.wallThickness ?? 2;
  } else if (spec.kind === "drawer_pull") {
    spec.width = spec.width ?? 96; spec.depth = spec.depth ?? 18; spec.height = spec.height ?? 22;
    spec.wallThickness = spec.wallThickness ?? 4;
  } else if (spec.kind === "cable_organizer") {
    spec.width = spec.width ?? 90; spec.depth = spec.depth ?? 25; spec.height = spec.height ?? 15;
    spec.slotCount = spec.slotCount ?? 5; spec.cableSlot = spec.cableSlot ?? 6;
  } else if (spec.kind === "l_bracket") {
    spec.width = spec.width ?? 40; spec.depth = spec.depth ?? 40; spec.height = spec.height ?? 40;
    spec.wallThickness = spec.wallThickness ?? 4;
  } else if (spec.kind === "mounting_plate") {
    spec.width = spec.width ?? 80; spec.depth = spec.depth ?? 40; spec.height = spec.height ?? 4;
  } else if (spec.kind === "sphere") {
    const d = spec.diameter ?? spec.width ?? 30;
    spec.diameter = d; spec.width = d; spec.depth = d; spec.height = d;
  } else if (spec.kind === "cylinder" || spec.kind === "tube" || spec.kind === "cone") {
    const d = spec.diameter ?? spec.width ?? 30;
    spec.diameter = d; spec.width = d; spec.depth = d;
    spec.height = spec.height ?? (spec.kind === "tube" ? 10 : 20);
    if (spec.kind === "tube" && !spec.centerHole && !spec.wallThickness) spec.wallThickness = 3;
  } else {
    spec.width = spec.width ?? 40; spec.depth = spec.depth ?? 40; spec.height = spec.height ?? 20;
    if (spec.kind === "hollow_box") {
      spec.wallThickness = spec.wallThickness ?? 2;
      spec.bottomThickness = spec.bottomThickness ?? spec.wallThickness;
    }
  }
  if (spec.lid && spec.lidClearance == null) spec.lidClearance = 0.3;

  return spec;
}

function addLid(ws, spec, W, D, H, wt, bt, cavW, cavD, steps) {
  let clr = spec.lidClearance ?? 0.3;
  if (spec.fitType === "slip" && (clr < 0.2 || clr > 0.4)) { spec.lidClearanceCorrected = { from: clr, to: 0.3 }; clr = 0.3; }
  if (spec.fitType === "press" && (clr < 0.1 || clr > 0.15)) { spec.lidClearanceCorrected = { from: clr, to: 0.12 }; clr = 0.12; }
  spec.lidClearance = clr;
  const lidH = Math.max(2, wt);
  const lidX = r2(W + 10);
  const lidTop = ws.add("box", { name: "lid_top", width: W, depth: D, height: lidH, x: lidX, y: 0, z: 0, part: "lid" });
  const lipW = r2(cavW - 2 * clr), lipD = r2(cavD - 2 * clr), lipH = Math.min(4, Math.max(2, r2(H - bt - 1)));
  if (lipW > 1 && lipD > 1) {
    const lip = ws.add("box", { name: "lid_lip", width: lipW, depth: lipD, height: lipH, x: r2(lidX + wt + clr), y: r2(wt + clr), z: lidH, part: "lid" });
    ws.align([lidTop, lip], "x", "center"); ws.align([lidTop, lip], "y", "center");
    ws.group([lidTop, lip], "lid");
    steps.push((steps.length + 1) + ". Lid: " + W + " × " + D + " × " + lidH + " mm top plate + centered " + lipW + " × " + lipD + " × " + lipH + " mm inner lip (" + clr + " mm clearance per side" + (spec.fitType ? ", " + spec.fitType + " fit" : "") + ") and Group.");
  }
}

function addFlatFeatures(ws, spec, steps) {
  const mainSolids = ws.shapes.filter((s) => s.role === "solid" && s.part !== "lid");
  if (!mainSolids.length) return;
  const top = Math.max(...mainSolids.map((s) => s.z + s.height));
  const mb = ws.measure(spec.lid ? "main" : null).outer;
  if (spec.kind === "keychain" && spec.keyringHole) {
    const d = spec.keyringHole;
    const margin = 3;
    ws.add("cylinder", { name: "keyring_hole", hole: true, diameter: d, height: r2(spec.height + 2), x: r2(mb.minX + margin), y: r2(mb.cy - d / 2), z: -1, part: "main" });
    steps.push((steps.length + 1) + ". Add a " + d + " mm Hole Cylinder keyring hole " + margin + " mm from the left edge, centered on Y, and Group.");
  }
  if (spec.fastener?.hexPocket) {
    const f = spec.fastener;
    const flat = r2(f.nutFlat + 0.3);
    const acrossCorners = r2(flat / Math.cos(Math.PI / 6));
    ws.add("cylinder", { name: "bolt_hole", hole: true, diameter: f.diameter, height: r2(spec.height + 2), x: r2(mb.cx - f.diameter / 2), y: r2(mb.cy - f.diameter / 2), z: -1, part: "main" });
    const pocketDepth = r2(Math.min(spec.height / 2, 4));
    ws.add("polygon", { name: "hex_nut_pocket", hole: true, sides: 6, width: acrossCorners, depth: acrossCorners, height: r2(pocketDepth + 0.5), x: r2(mb.cx - acrossCorners / 2), y: r2(mb.cy - acrossCorners / 2), z: r2(top - pocketDepth), part: "main" });
    spec.fastener.pocketFlat = flat;
    spec.fastener.pocketDepth = pocketDepth;
    steps.push((steps.length + 1) + ". Add a " + f.diameter + " mm Hole Cylinder through the center, then a 6-sided Hole Polygon " + flat + " mm flat-to-flat (" + f.size + " nut + 0.3 mm) sunk " + pocketDepth + " mm from the top, center-align with L, and Group.");
  } else if (spec.fastener?.countersunk) {
    const f = spec.fastener;
    const holes = ws.shapes.filter((s) => s.role === "hole" && /^screw_hole_/.test(s.name));
    const recess = r2(Math.min(spec.height / 2, 1.7));
    for (const h of holes) {
      ws.add("cone", { name: "countersink_" + h.name, hole: true, width: f.headDia, depth: f.headDia, height: recess, x: r2(h.x + h.width / 2 - f.headDia / 2), y: r2(h.y + h.depth / 2 - f.headDia / 2), z: r2(top - recess), part: "main" });
    }
    steps.push((steps.length + 1) + ". Countersink each " + f.size + " hole (" + f.diameter + " mm) with a Hole Cone " + f.headDia + " mm wide, " + recess + " mm deep, from the top face, then Group.");
  }
  if (spec.label) {
    const availW = r2(mb.width - (spec.kind === "keychain" ? spec.keyringHole + 8 : 6));
    const chars = Math.max(1, spec.label.text.length);
    const charW = Math.min(availW / chars / 0.7, r2((mb.depth - 4) * 0.7), 12);
    const tw = r2(Math.min(availW, chars * charW * 0.7 + 1));
    const td = r2(Math.min(mb.depth - 4, charW * 1.3));
    const engraved = spec.label.mode === "engraved";
    const th = engraved ? 0.6 : 0.8;
    const cx = spec.kind === "keychain" ? r2(mb.minX + spec.keyringHole + 6 + availW / 2) : mb.cx;
    ws.add("text", { name: "label_text", text: spec.label.text, hole: engraved, width: tw, depth: td, height: th, x: r2(cx - tw / 2), y: r2(mb.cy - td / 2), z: engraved ? r2(top - th) : top, part: "main" });
    steps.push((steps.length + 1) + ". Add a " + (engraved ? "Hole" : "Solid") + " Text shape \"" + spec.label.text + "\" (" + tw + " × " + td + " mm) centered on the top face for " + (engraved ? "engraved" : "embossed") + " lettering, then Group.");
  }
}

/** Ruler measurement of the body (embossed text sitting on top is excluded from the body height). */
function bodyMeasure(ws, spec) {
  const labels = ws.shapes.filter((s) => s.type === "text" && s.role === "solid");
  labels.forEach((s) => { s.role = "label"; });
  const m = ws.measure(spec.lid ? "main" : null);
  labels.forEach((s) => { s.role = "solid"; });
  return m;
}

/** Build the design inside the Tinkercad Replica, run Ruler measure -> verify -> self-correct loop, and export STL. */
export function buildAndVerifyDesign(spec) {
  const ws = new TinkercadWorkspace({ snapGrid: 0.1 });
  const steps = [];
  const W = spec.width, D = spec.depth, H = spec.height;


  if (["organizer", "battery_holder"].includes(spec.kind)) {
    const wt = spec.wallThickness || 2;
    const bt = spec.bottomThickness || wt;
    const outer = ws.add("box", { name: "outer_box", width: W, depth: D, height: H, x: 0, y: 0, z: 0, part: "main" });
    const cavW = r2(W - 2 * wt), cavD = r2(D - 2 * wt);
    const cav = ws.add("box", { name: "cavity", hole: true, width: cavW, depth: cavD, height: r2(H - bt + 1), x: wt, y: wt, z: bt, part: "main" });
    ws.align([outer, cav], "x", "center"); ws.align([outer, cav], "y", "center");
    const members = [outer, cav];
    steps.push("1. Drag a Solid Box (" + W + " × " + D + " × " + H + " mm), add a Hole Box cavity (" + cavW + " × " + cavD + " mm) raised to Z = " + bt + " mm, center-align with L, and Ctrl+G to Group.");
    if (spec.kind === "battery_holder" && spec.battery) {
      const b = spec.battery;
      const slotW = r2(b.length + 1), slotD = r2(b.diameter + 0.6);
      spec.batterySlot = { width: slotW, depth: slotD };
      ws.scale(cav, slotW, slotD);
      ws.align([outer, cav], "x", "center"); ws.align([outer, cav], "y", "center");
      steps.push("2. Size the cavity to the battery slot " + slotW + " × " + slotD + " mm (fits " + spec.reference.toUpperCase() + " " + b.diameter + " × " + b.length + " mm with clearance).");
    }
    const n = spec.kind === "organizer" ? (spec.compartments || 2) : 1;
    if (n >= 2) {
      const innerW = r2(W - 2 * wt);
      const compW = r2((innerW - (n - 1) * wt) / n);
      for (let i = 1; i < n; i++) {
        const dx = r2(wt + i * compW + (i - 1) * wt);
        members.push(ws.add("box", { name: "divider_" + i, width: wt, depth: r2(D - 2 * wt), height: r2(H - bt), x: dx, y: wt, z: bt, part: "main" }));
      }
      steps.push((steps.length + 1) + ". Add " + (n - 1) + " Solid divider wall(s) " + wt + " mm thick, evenly spaced, making " + n + " compartments of " + compW + " mm inner width each, then Ctrl+G to Group.");
    }
    ws.group(members, spec.kind);
    if (spec.lid) addLid(ws, spec, W, D, H, wt, bt, r2(W - 2 * wt), r2(D - 2 * wt), steps);
  } else if (spec.kind === "hollow_box") {
    const wt = spec.wallThickness || 2;
    const bt = spec.bottomThickness || wt;
    const outer = ws.add("box", { name: "outer_box", width: W, depth: D, height: H, x: 0, y: 0, z: 0, part: "main" });
    steps.push("1. Drag a Solid Box onto the workplane and set it to " + W + " × " + D + " × " + H + " mm.");
    const cavW = r2(W - 2 * wt), cavD = r2(D - 2 * wt), cavH = r2(H - bt + 1);
    if (cavW > 0 && cavD > 0 && cavH > 0) {
      const cav = ws.add("box", { name: "cavity", hole: true, width: cavW, depth: cavD, height: cavH, x: wt, y: wt, z: bt, part: "main" });
      ws.align([outer, cav], "x", "center");
      ws.align([outer, cav], "y", "center");
      ws.group([outer, cav], "enclosure");
      steps.push("2. Add a Hole Box sized " + cavW + " × " + cavD + " × " + r2(H - bt) + " mm at Z = " + bt + " mm, press L to center-align X/Y, and Ctrl+G to Group (leaves exact " + wt + " mm walls and " + bt + " mm floor).");
    }
    if (spec.lid) addLid(ws, spec, W, D, H, wt, bt, cavW, cavD, steps);
  } else if (spec.kind === "tube" || spec.kind === "cylinder") {
    const cyl = ws.add("cylinder", { name: "outer_cyl", diameter: W, height: H, x: 0, y: 0, z: 0, sides: 64 });
    steps.push("1. Drag a Solid Cylinder onto the workplane: " + W + " mm diameter × " + H + " mm tall (64 sides).");
    const holeDia = spec.centerHole ?? (spec.kind === "tube" && spec.wallThickness ? r2(W - 2 * spec.wallThickness) : null);
    if (holeDia && holeDia > 0) {
      const hole = ws.add("cylinder", { name: "center_hole", hole: true, diameter: holeDia, height: r2(H + 2), x: 0, y: 0, z: -1, sides: 64 });
      ws.align([cyl, hole], "x", "center");
      ws.align([cyl, hole], "y", "center");
      ws.group([cyl, hole], "ring_or_tube");
      steps.push("2. Add a Hole Cylinder (" + holeDia + " mm diameter), press L to center-align X/Y, and Ctrl+G to Group.");
    }
  } else if (spec.kind === "mounting_plate") {
    const plate = ws.add("box", { name: "plate", width: W, depth: D, height: H, x: 0, y: 0, z: 0 });
    steps.push("1. Drag a Solid Box onto the workplane: " + W + " × " + D + " × " + H + " mm.");
    const sh = spec.screwHoles || { count: 2, diameter: 5, margin: 10 };
    const holeList = [plate];
    if (sh.count === 2) {
      const r = sh.diameter / 2;
      const cy = r2(D / 2 - r);
      holeList.push(ws.add("cylinder", { name: "screw_hole_1", hole: true, diameter: sh.diameter, height: r2(H + 2), x: r2(sh.margin - r), y: cy, z: -1 }));
      holeList.push(ws.add("cylinder", { name: "screw_hole_2", hole: true, diameter: sh.diameter, height: r2(H + 2), x: r2(W - sh.margin - r), y: cy, z: -1 }));
      steps.push("2. Place two " + sh.diameter + " mm Hole Cylinders centered on Y, " + sh.margin + " mm from each end (X = " + sh.margin + " mm and " + r2(W - sh.margin) + " mm), and Ctrl+G to Group.");
    } else {
      const r = sh.diameter / 2;
      const pts = [[sh.margin, sh.margin], [W - sh.margin, sh.margin], [sh.margin, D - sh.margin], [W - sh.margin, D - sh.margin]];
      pts.forEach(([px, py], i) => holeList.push(ws.add("cylinder", { name: "screw_hole_" + (i + 1), hole: true, diameter: sh.diameter, height: r2(H + 2), x: r2(px - r), y: r2(py - r), z: -1 })));
      steps.push("2. Place four " + sh.diameter + " mm Hole Cylinders " + sh.margin + " mm from each corner edge, and Ctrl+G to Group.");
    }
    ws.group(holeList, "mounting_plate");
  } else if (spec.kind === "l_bracket") {
    const t = spec.wallThickness || 4;
    const base = ws.add("box", { name: "base_leg", width: W, depth: D, height: t, x: 0, y: 0, z: 0 });
    const upright = ws.add("box", { name: "upright_leg", width: W, depth: t, height: H, x: 0, y: 0, z: 0 });
    const members = [base, upright];
    steps.push("1. Create base Box (" + W + " × " + D + " × " + t + " mm) and upright Box (" + W + " × " + t + " × " + H + " mm), align back edges (L key), and Group.");
    if (spec.screwHoles) {
      const r = spec.screwHoles.diameter / 2;
      members.push(ws.add("cylinder", { name: "base_hole", hole: true, diameter: spec.screwHoles.diameter, height: r2(t + 2), x: r2(W / 2 - r), y: r2(D - spec.screwHoles.margin - r), z: -1 }));
      steps.push("2. Add " + spec.screwHoles.diameter + " mm mounting hole " + spec.screwHoles.margin + " mm from the front edge and Ctrl+G to Group.");
    }
    ws.group(members, "l_bracket");
  } else if (spec.kind === "phone_stand") {
    const t = spec.wallThickness || 4;
    const base = ws.add("box", { name: "stand_base", width: W, depth: D, height: t, x: 0, y: 0, z: 0 });
    const back = ws.add("box", { name: "stand_back", width: W, depth: t, height: H, x: 0, y: r2(D - t), z: 0 });
    const lip = ws.add("box", { name: "front_lip", width: W, depth: t, height: 14, x: 0, y: 0, z: 0 });
    const members = [base, back, lip];
    steps.push("1. Build base (" + W + " × " + D + " × " + t + " mm), backrest (" + W + " × " + t + " × " + H + " mm at rear), and front lip (" + W + " × " + t + " × 14 mm).");
    if (spec.cableSlot) {
      const slot = ws.add("box", { name: "cable_slot", hole: true, width: spec.cableSlot, depth: r2(D + 2), height: r2(t + 16), x: r2((W - spec.cableSlot) / 2), y: -1, z: -1 });
      members.push(slot);
      steps.push("2. Center a " + spec.cableSlot + " mm wide Hole Box for the charging cable slot, align X-center (L), and Ctrl+G to Group.");
    }
    ws.group(members, "phone_stand");
  } else if (spec.kind === "cable_organizer") {
    const body = ws.add("box", { name: "organizer_body", width: W, depth: D, height: H, x: 0, y: 0, z: 0 });
    const n = spec.slotCount || 5;
    const sw = spec.cableSlot || 6;
    const step = W / (n + 1);
    const members = [body];
    for (let i = 1; i <= n; i++) {
      members.push(ws.add("box", { name: "cable_slot_" + i, hole: true, width: sw, depth: r2(D * 0.7), height: r2(H + 2), x: r2(i * step - sw / 2), y: 0, z: -1 }));
    }
    ws.group(members, "cable_organizer");
    steps.push("1. Drag a Solid Box (" + W + " × " + D + " × " + H + " mm), cut " + n + " evenly spaced " + sw + " mm Hole slots along X, and Ctrl+G to Group.");
  } else if (spec.kind === "ref_holder") {
    const wt = spec.wallThickness || 2, bt = spec.bottomThickness || 2;
    const outer = ws.add("box", { name: "outer_box", width: W, depth: D, height: H, x: 0, y: 0, z: 0, part: "main" });
    const cav = ws.add("box", { name: "cavity", hole: true, width: r2(W - 2 * wt), depth: r2(D - 2 * wt), height: r2(H - bt + 1), x: wt, y: wt, z: bt, part: "main" });
    ws.align([outer, cav], "x", "center"); ws.align([outer, cav], "y", "center");
    ws.group([outer, cav], "ref_holder");
    steps.push("1. Solid Box " + W + " × " + D + " × " + H + " mm, Hole Box cavity " + r2(W - 2 * wt) + " × " + r2(D - 2 * wt) + " mm (" + (spec.reference || "reference object") + " size + 0.6 mm clearance), center with L, and Group.");
  } else if (spec.kind === "port_cover") {
    const body = ws.add("box", { name: "cover_body", width: W, depth: D, height: H, x: 0, y: 0, z: 0, part: "main" });
    const sl = spec.usbSlot || { width: 8.64, depth: 2.86 };
    const hole = ws.add("box", { name: "usb_c_slot", hole: true, width: sl.width, depth: sl.depth, height: r2(H - 2 + 0.01), x: r2((W - sl.width) / 2), y: r2((D - sl.depth) / 2), z: -0.005, part: "main" });
    ws.align([body, hole], "x", "center"); ws.align([body, hole], "y", "center");
    ws.group([body, hole], "port_cover");
    steps.push("1. Solid Box " + W + " × " + D + " × " + H + " mm, Hole Box USB-C slot " + sl.width + " × " + sl.depth + " mm cut from the bottom leaving a 2 mm cap, center with L, and Group.");
  } else if (spec.kind === "coaster" && spec.round) {
    ws.add("cylinder", { name: "coaster", diameter: W, height: H, x: 0, y: 0, z: 0, sides: 64 });
    steps.push("1. Drag a Solid Cylinder (" + W + " mm diameter × " + H + " mm tall) onto the workplane.");
  } else if (["coaster", "keychain", "nameplate"].includes(spec.kind)) {
    ws.add("box", { name: spec.kind + "_base", width: W, depth: D, height: H, x: 0, y: 0, z: 0 });
    steps.push("1. Drag a Solid Box (" + W + " × " + D + " × " + H + " mm) onto the workplane as the " + spec.kind + " base.");
  } else if (spec.kind === "headphone_stand") {
    const t = spec.wallThickness || 4;
    ws.add("box", { name: "stand_base", width: W, depth: D, height: t, x: 0, y: 0, z: 0 });
    ws.add("box", { name: "stand_post", width: t * 3, depth: t * 3, height: r2(H - t), x: r2((W - t * 3) / 2), y: r2((D - t * 3) / 2), z: t });
    ws.add("box", { name: "stand_arm", width: r2(W * 0.6), depth: r2(D * 0.4), height: t, x: r2(W * 0.2), y: r2(D * 0.3), z: r2(H - t) });
    ws.group(ws.shapes, "headphone_stand");
    steps.push("1. Build base (" + W + " × " + D + " × " + t + " mm), centered post up to " + H + " mm, and a top arm for the headband, then Group.");
  } else if (spec.kind === "laptop_stand") {
    const t = spec.wallThickness || 6;
    const mb = REFERENCE_OBJECTS.macbook;
    ws.add("box", { name: "stand_base", width: W, depth: D, height: t, x: 0, y: 0, z: 0 });
    ws.add("box", { name: "left_riser", width: t, depth: D, height: r2(H - t), x: 0, y: 0, z: t });
    ws.add("box", { name: "right_riser", width: t, depth: D, height: r2(H - t), x: r2(W - t), y: 0, z: t });
    ws.add("box", { name: "top_deck", width: W, depth: D, height: t, x: 0, y: 0, z: r2(H - t) });
    ws.group(ws.shapes, "laptop_stand");
    steps.push("1. Build base and top deck (" + W + " × " + D + " × " + t + " mm) joined by two " + t + " mm risers up to " + H + " mm, and Group. Deck is " + W + " mm wide for a MacBook (" + mb.width + " × " + mb.depth + " × " + mb.thickness + " mm).");
  } else if (spec.kind === "wall_hook" || spec.kind === "camera_mount") {
    const t = spec.wallThickness || 4;
    ws.add("box", { name: "wall_plate", width: W, depth: t, height: H, x: 0, y: r2(D - t), z: 0 });
    ws.add("box", { name: "hook_arm", width: W, depth: D, height: t, x: 0, y: 0, z: 0 });
    ws.group(ws.shapes, spec.kind);
    steps.push("1. Build wall plate (" + W + " × " + t + " × " + H + " mm) and projecting arm (" + W + " × " + D + " × " + t + " mm), align, and Group.");
  } else if (spec.kind === "adapter") {
    const wt = spec.wallThickness || 2;
    const cyl = ws.add("cylinder", { name: "adapter_body", diameter: W, height: H, x: 0, y: 0, z: 0, sides: 64 });
    const inner = spec.centerHole ?? r2(W - 2 * wt);
    const hole = ws.add("cylinder", { name: "center_hole", hole: true, diameter: inner, height: r2(H + 2), x: 0, y: 0, z: -1, sides: 64 });
    ws.align([cyl, hole], "x", "center"); ws.align([cyl, hole], "y", "center");
    ws.group([cyl, hole], "adapter");
    steps.push("1. Solid Cylinder " + W + " mm Ø × " + H + " mm, Hole Cylinder " + inner + " mm Ø centered with L, and Group.");
  } else if (spec.kind === "phone_case") {
    const wt = spec.wallThickness || 2;
    const outer = ws.add("box", { name: "case_outer", width: W, depth: D, height: H, x: 0, y: 0, z: 0 });
    const cav = ws.add("box", { name: "cavity", hole: true, width: r2(W - 2 * wt), depth: r2(D - wt), height: r2(H - wt), x: wt, y: 0, z: wt });
    ws.group([outer, cav], "phone_case");
    steps.push("1. Solid Box " + W + " × " + D + " × " + H + " mm with a Hole Box cavity leaving " + wt + " mm walls, open at the front, then Group.");
  } else if (spec.kind === "cable_clip") {
    const t = spec.wallThickness || 2;
    ws.add("box", { name: "clip_base", width: W, depth: D, height: t, x: 0, y: 0, z: 0 });
    ws.add("box", { name: "clip_arm", width: W, depth: t, height: H, x: 0, y: r2(D - t), z: 0 });
    ws.group(ws.shapes, "cable_clip");
    steps.push("1. Build a " + W + " × " + D + " × " + t + " mm base and a " + H + " mm clip arm, then Group.");
  } else if (spec.kind === "drawer_pull") {
    const t = spec.wallThickness || 4;
    ws.add("box", { name: "pull_bar", width: W, depth: t, height: t, x: 0, y: r2((D - t) / 2), z: r2(H - t) });
    ws.add("box", { name: "pull_left", width: t, depth: D, height: H, x: 0, y: 0, z: 0 });
    ws.add("box", { name: "pull_right", width: t, depth: D, height: H, x: r2(W - t), y: 0, z: 0 });
    ws.group(ws.shapes, "drawer_pull");
    steps.push("1. Build two " + t + " mm posts and a " + W + " mm pull bar up to " + H + " mm, then Group.");
  } else if (spec.kind === "sphere" || spec.kind === "cone" || spec.kind === "pyramid") {
    ws.add(spec.kind, { name: spec.kind + "_main", diameter: W, width: W, depth: D, height: H, x: 0, y: 0, z: 0 });
    steps.push("1. Drag a Solid " + spec.kind[0].toUpperCase() + spec.kind.slice(1) + " onto the workplane sized " + W + " × " + D + " × " + H + " mm.");
  } else {
    const box = ws.add("box", { name: "solid_box", width: W, depth: D, height: H, x: 0, y: 0, z: 0 });
    steps.push("1. Drag a Solid Box onto the workplane and set it to " + W + " × " + D + " × " + H + " mm.");
    if (spec.centerHole) {
      const hole = ws.add("cylinder", { name: "center_hole", hole: true, diameter: spec.centerHole, height: r2(H + 2), x: 0, y: 0, z: -1 });
      ws.align([box, hole], "x", "center");
      ws.align([box, hole], "y", "center");
      ws.group([box, hole], "box_with_hole");
      steps.push("2. Add a " + spec.centerHole + " mm Hole Cylinder, press L to center-align X/Y, and Ctrl+G to Group.");
    }
  }

  for (const s of ws.shapes) {
    if (s.role === "solid" && s.name !== "lid_lip") ws.dropToWorkplane(s);
  }

  addFlatFeatures(ws, spec, steps);

  // Measure -> Verify -> Self-Correct Loop (ensures <= 0.05 mm dimensional error on primary part)
  let m = bodyMeasure(ws, spec);
  let corrections = 0;
  for (let pass = 0; pass < 3; pass++) {
    const errW = Math.abs(m.outer.width - W);
    const errD = Math.abs(m.outer.depth - D);
    const errH = Math.abs(m.outer.height - H);
    if (errW <= 0.05 && errD <= 0.05 && errH <= 0.05 && m.onWorkplane) break;
    if (pass === 0 && corrections === 0 && errW <= 0.05 && errD <= 0.05 && errH <= 0.05) break;
    const primary = ws.shapes.find((s) => s.role === "solid" && s.part === "main");
    if (primary) {
      ws.scale(primary, W, D, H);
      ws.dropToWorkplane(primary);
      corrections++;
    }
    m = bodyMeasure(ws, spec);
  }

  const fullMeasure = ws.measure();
  if (spec.wallThickness && spec.hollow !== false && ["hollow_box", "organizer", "battery_holder"].includes(spec.kind) && spec.wallThickness * 2 >= Math.min(W, D)) {
    fullMeasure.warnings.push("Wall thickness (" + spec.wallThickness + " mm) is thicker than half the part width, so the walls meet and leave no cavity.");
  }
  const maxErrorMm = r2(Math.max(
    Math.abs(m.outer.width - W),
    Math.abs(m.outer.depth - D),
    Math.abs(m.outer.height - H),
  ));

  const stlName = "jj_" + spec.kind + "_" + Math.round(W) + "x" + Math.round(D) + "x" + Math.round(H) + "mm";
  const { stl, triangles } = ws.exportSTL(stlName);
  const stlCheck = parseSTLBounds(stl);
  const stlId = storeStl(stlName + ".stl", stl);

  return {
    spec, measure: m, fullMeasure, maxErrorMm, corrections, steps,
    stlId, stlUrl: "/api/tinkercad/stl/" + stlId, stlFilename: stlName + ".stl",
    triangles, stlCheck,
  };
}

/** Format a concise, Todd-friendly JJ reply with verified Ruler measurements, Tinkercad steps, and STL link. */
export function formatDesignReply(res) {
  const m = res.measure;
  const lines = [
    "Built and verified your **" + res.spec.kind.replace(/_/g, " ") + "** in Tinkercad:",
    "- **Ruler check**: " + m.outer.width + " × " + m.outer.depth + " × " + m.outer.height + ' mm (' + m.inches.width + '" × ' + m.inches.depth + '" × ' + m.inches.height + '"), resting flat at Z = 0 mm (error ≤ ' + res.maxErrorMm + " mm).",
  ];
  if (m.walls.minWall) {
    lines.push("- **Walls**: " + (m.walls.left ?? m.walls.tubeWall) + " mm side walls" + (m.walls.bottom ? ", " + m.walls.bottom + " mm floor" : "") + ".");
  }
  if (m.holes.length) {
    const holeDesc = m.holes.filter((h) => h.name !== "cavity").map((h) => h.diameter ? h.diameter + " mm Ø" : h.width + "×" + h.depth + " mm");
    if (holeDesc.length) lines.push("- **Holes/slots**: " + holeDesc.join(", ") + ".");
  }
  if (res.fullMeasure.clearance?.average != null) {
    lines.push("- **Lid clearance**: " + res.fullMeasure.clearance.average + " mm per side (" + (res.fullMeasure.clearance.printableFit ? "great 3D-print fit" : "check tolerance") + ").");
  }
  lines.push("- **Print check**: " + (m.fitsBambuBed ? "Fits Bambu Lab 256 mm bed" : "Exceeds 256 mm Bambu bed") + " (" + res.triangles + " STL triangles).");
  for (const w of res.fullMeasure.warnings) lines.push("- **Warning**: " + w);
  lines.push("", "**Tinkercad build steps**:", ...res.steps);
  if (res.fullMeasure.compartments) lines.push("- **Compartments**: " + res.fullMeasure.compartments.count + " × " + res.fullMeasure.compartments.widths.join(" / ") + " mm inner width.");
  if (res.spec.fastener) lines.push("- **Fasteners**: " + res.spec.fastener.count + " × " + res.spec.fastener.size + " (" + res.spec.fastener.diameter + " mm clearance" + (res.spec.fastener.countersunk ? ", countersunk " + res.spec.fastener.headDia + " mm" : "") + (res.spec.fastener.hexPocket ? ", hex nut pocket " + res.spec.fastener.pocketFlat + " mm flat-to-flat" : "") + ").");
  if (res.fullMeasure.texts?.length) lines.push("- **Text**: \"" + res.fullMeasure.texts[0].text + "\" " + res.fullMeasure.texts[0].mode + (res.fullMeasure.texts[0].fits ? ", fits the top face." : ", too big for the top face."));
  if (res.spec.lidClearanceCorrected) lines.push("- **Fit corrected**: lid clearance adjusted from " + res.spec.lidClearanceCorrected.from + " mm to " + res.spec.lidClearanceCorrected.to + " mm for a " + res.spec.fitType + " fit.");
  lines.push("", "[Download Tinkercad STL](" + res.stlUrl + ") — " + res.stlFilename);
  return lines.join("\n");
}
