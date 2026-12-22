/** Maker 3D knowledge: 27 Grok Bot shapes, 29 bot mappings, replica STLs, Tinkercad + Waffles rules. */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { storeStl } from "./tinkercad.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, "maker-shapes.json"), "utf8"));

export const SHAPE_NAMES = Object.keys(DATA.shapes);
export const SHAPE_ALIASES = DATA.aliases;
export const JACKSON_BOTS = DATA.bots;
export const REPLICA_SPEC = {
  sizeMm: 50.8,
  heightMm: 10.0,
  eyeDepthMm: 1.0,
  layerMm: 0.2,
  eyeLayers: 5,
  bodySolidMm: 9.0,
};

export const TINKERCAD_WORKFLOW = {
  dashboard: "https://www.tinkercad.com/dashboard",
  importUnits: "Millimeters",
  importScale: 100,
  bodyFirst: true,
  eyesRaiseZMm: 9.0,
  contrastingColors: true,
  exportFormats: [".STL", ".OBJ"],
  prefer3mf: true,
};

export const WAFFLES_RULES = {
  printer: "Waffles",
  machine: "Bambu Lab P1S",
  preset: "Bambu Lab P1S 0.4 nozzle",
  process: "0.20mm Standard @BBL X1C",
  oneWindow: true,
  neverMixPlaPetg: true,
  checkAms: true,
  clearBed: true,
  confirmBeforeSend: true,
  app: "/Applications/BambuStudio.app",
};

const COLOR_HEX = {
  black: "#1a1a1a", violet: "#7c3aed", cyan: "#22d3ee", orange: "#f97316",
  brown: "#8b5a2b", yellow: "#eab308", green: "#22c55e", blue: "#3b82f6",
  gray: "#9ca3af", grey: "#9ca3af", white: "#ffffff",
};

function r2(n) { return Math.round(n * 1000) / 1000; }
function r4(n) { return Math.round(n * 10000) / 10000; }

export function resolveShapeName(name) {
  const key = String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (DATA.shapes[key]) return key;
  const alias = SHAPE_ALIASES[key];
  return alias && DATA.shapes[alias] ? alias : null;
}

export function lookupBot(name) {
  const raw = String(name || "").trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  const exact = JACKSON_BOTS.find((b) => b.name.toLowerCase() === low);
  if (exact) return exact;
  const stripped = JACKSON_BOTS.find((b) => b.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === low.replace(/[^a-z0-9]+/g, " ").trim());
  if (stripped) return stripped;
  return JACKSON_BOTS.find((b) => low.includes(b.name.toLowerCase().split(/[^a-z0-9]+/)[0]) && b.name.toLowerCase().split(/[^a-z0-9]+/)[0].length >= 3) || null;
}

export function botShape(name) {
  const bot = lookupBot(name);
  if (!bot) return null;
  return { ...bot, shape: resolveShapeName(bot.shape) || bot.shape };
}

export function parseReplicaRequest(message) {
  const text = String(message || "").trim();
  if (!text) return null;
  const low = text.toLowerCase();
  const wants3d = /\b(?:3d\s+(?:model|print|replica|design)|replica|grok\s+bot)\b/.test(low)
    || (/\b(?:make|build|design|create|model)\b/.test(low) && /\b(?:replica|grok\s+bot|osmo)\b/.test(low));
  if (!wants3d) return null;
  if (/\b(?:box|block|plate|enclosure|bracket|phone\s+stand|washer|spacer)\b/.test(low) && !/\b(?:replica|osmo|grok\s+bot)\b/.test(low)) return null;
  if (/\b(?:bambu|slice|latest stl|open the latest)\b/.test(low) && !/\b(?:replica|3d model|grok bot)\b/.test(low)) return null;

  let bot = null;
  for (const b of JACKSON_BOTS) {
    const token = b.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)[0];
    if (token && token.length >= 3 && new RegExp("\\b" + token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(text)) {
      bot = b;
      break;
    }
  }
  let shape = bot ? resolveShapeName(bot.shape) : null;
  if (!shape) {
    for (const name of SHAPE_NAMES) {
      if (new RegExp("\\b" + name + "\\b", "i").test(low)) { shape = name; break; }
    }
  }
  if (!shape && /\b(?:grok\s+bot\s+replica|bot\s+replica|replica for waffles)\b/.test(low)) {
    bot = lookupBot("Osmo");
    shape = "teardrop";
  }
  if (!shape) return null;
  const color = bot?.color || (/\borange\b/.test(low) ? "orange" : null);
  return {
    bot: bot?.name || null,
    shape,
    color,
    sizeMm: REPLICA_SPEC.sizeMm,
    heightMm: REPLICA_SPEC.heightMm,
    eyeDepthMm: REPLICA_SPEC.eyeDepthMm,
    forWaffles: /\b(?:waffles|bambu|p1s|print)\b/.test(low),
  };
}

function area(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function ensureCcw(poly) {
  return area(poly) < 0 ? poly.slice().reverse() : poly.slice();
}
function ensureCw(poly) {
  return area(poly) > 0 ? poly.slice().reverse() : poly.slice();
}

function boundsOf(poly) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function centroid(poly) {
  let x = 0, y = 0, a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const c = x1 * y2 - x2 * y1;
    a += c; x += (x1 + x2) * c; y += (y1 + y2) * c;
  }
  if (Math.abs(a) < 1e-9) {
    const b = boundsOf(poly);
    return [b.cx, b.cy];
  }
  return [x / (3 * a), y / (3 * a)];
}

function samePt(a, b) {
  return Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
}

function dedupeRing(poly) {
  const out = [];
  for (const p of poly) {
    if (!out.length || !samePt(out[out.length - 1], p)) out.push(p);
  }
  if (out.length > 1 && samePt(out[0], out[out.length - 1])) out.pop();
  return out;
}

function pointInTri(p, a, b, c) {
  const s = (a[1] - c[1]) * (p[0] - c[0]) + (c[0] - a[0]) * (p[1] - c[1]);
  const t = (c[1] - b[1]) * (p[0] - c[0]) + (b[0] - c[0]) * (p[1] - c[1]);
  if ((s < 0) !== (t < 0) && s !== 0 && t !== 0) return false;
  const d = (b[1] - a[1]) * (c[0] - a[0]) + (a[0] - b[0]) * (c[1] - a[1]);
  return d < 0 ? (s <= 0 && s + t >= d) : (s >= 0 && s + t <= d);
}

function strictlyInside(p, a, b, c) {
  if (samePt(p, a) || samePt(p, b) || samePt(p, c)) return false;
  const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const c1 = cross(a, b, p), c2 = cross(b, c, p), c3 = cross(c, a, p);
  const hasNeg = c1 < -1e-10 || c2 < -1e-10 || c3 < -1e-10;
  const hasPos = c1 > 1e-10 || c2 > 1e-10 || c3 > 1e-10;
  return !(hasNeg && hasPos) && Math.abs(c1) > 1e-10 && Math.abs(c2) > 1e-10 && Math.abs(c3) > 1e-10;
}

function isEar(poly, i) {
  const n = poly.length;
  const a = poly[(i + n - 1) % n], b = poly[i], c = poly[(i + 1) % n];
  if (samePt(a, b) || samePt(b, c) || samePt(a, c)) return false;
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (cross <= 1e-12) return false;
  for (let j = 0; j < n; j++) {
    if (j === i || j === (i + n - 1) % n || j === (i + 1) % n) continue;
    if (strictlyInside(poly[j], a, b, c)) return false;
  }
  return true;
}

function earClip(poly) {
  const pts = dedupeRing(ensureCcw(dedupeRing(poly))).map((p) => p.slice());
  const tris = [];
  let guard = 0;
  while (pts.length > 3 && guard++ < 8000) {
    let clipped = false;
    for (let i = 0; i < pts.length; i++) {
      if (!isEar(pts, i)) continue;
      const n = pts.length;
      tris.push([pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]]);
      pts.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Drop a leftover collinear vertex and keep going.
      let dropped = false;
      for (let i = 0; i < pts.length; i++) {
        const n = pts.length;
        const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n];
        const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(cross) <= 1e-10) { pts.splice(i, 1); dropped = true; break; }
      }
      if (!dropped) break;
    }
  }
  if (pts.length === 3) tris.push([pts[0], pts[1], pts[2]]);
  return tris;
}

function segsIntersect(a, b, c, d) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function visibleBridge(outer, holePt) {
  let best = null, bestD = Infinity;
  for (let i = 0; i < outer.length; i++) {
    const p = outer[i];
    const d = (p[0] - holePt[0]) ** 2 + (p[1] - holePt[1]) ** 2;
    if (d >= bestD) continue;
    let blocked = false;
    for (let j = 0; j < outer.length; j++) {
      const a = outer[j], b = outer[(j + 1) % outer.length];
      if (samePt(a, p) || samePt(b, p)) continue;
      if (segsIntersect(holePt, p, a, b)) { blocked = true; break; }
    }
    if (!blocked) { best = i; bestD = d; }
  }
  return best == null ? 0 : best;
}

function keyhole(outer, holes) {
  let poly = ensureCcw(outer);
  const hs = holes.map((h) => ensureCw(h)).sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));
  for (const hole of hs) {
    let hi = 0;
    for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[hi][0]) hi = i;
    const oi = visibleBridge(poly, hole[hi]);
    const next = [];
    for (let i = 0; i <= oi; i++) next.push(poly[i]);
    for (let k = 0; k < hole.length; k++) next.push(hole[(hi + k) % hole.length]);
    next.push(hole[hi]);
    next.push(poly[oi]);
    for (let i = oi + 1; i < poly.length; i++) next.push(poly[i]);
    poly = next;
  }
  return dedupeRing(poly);
}

function triangulate(outer, holes = []) {
  if (!holes.length) return earClip(outer);
  return earClip(keyhole(outer, holes));
}

function scalePolys(outline, eyes, sizeMm) {
  const b = boundsOf(outline);
  const S = sizeMm / Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const tf = ([x, y]) => [r4((x - b.cx) * S), r4((y - b.cy) * S)];
  return { body: outline.map(tf), eyes: eyes.map((e) => e.map(tf)), scale: S };
}

function normal(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const L = Math.hypot(nx, ny, nz) || 1;
  return [nx / L, ny / L, nz / L];
}

function pushTri(faces, a, b, c) {
  faces.push({ n: normal(a, b, c), v: [a, b, c] });
}

function addCap(faces, tris, z, up) {
  for (const [a, b, c] of tris) {
    const A = [a[0], a[1], z], B = [b[0], b[1], z], C = [c[0], c[1], z];
    if (up) pushTri(faces, A, B, C);
    else pushTri(faces, A, C, B);
  }
}

function addWalls(faces, ring, z0, z1, outward) {
  const poly = outward ? ensureCcw(ring) : ensureCw(ring);
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const a = [x1, y1, z0], b = [x2, y2, z0], c = [x2, y2, z1], d = [x1, y1, z1];
    pushTri(faces, a, b, c);
    pushTri(faces, a, c, d);
  }
}

function meshBounds(faces) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const f of faces) for (const [x, y, z] of f.v) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }
  return { minX, minY, minZ, maxX, maxY, maxZ, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function watertight(faces) {
  const edges = new Map();
  const key = (p, q) => {
    const a = p.map((n) => n.toFixed(4)).join(",");
    const b = q.map((n) => n.toFixed(4)).join(",");
    return a < b ? a + "|" + b : b + "|" + a;
  };
  for (const f of faces) {
    for (let i = 0; i < 3; i++) {
      const k = key(f.v[i], f.v[(i + 1) % 3]);
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  }
  for (const n of edges.values()) if (n !== 2) return false;
  return faces.length > 0;
}

function toStl(name, faces) {
  const lines = ["solid " + name];
  for (const f of faces) {
    lines.push("  facet normal " + f.n.map((n) => n.toFixed(6)).join(" "));
    lines.push("    outer loop");
    for (const v of f.v) lines.push("      vertex " + v.map((n) => n.toFixed(6)).join(" "));
    lines.push("    endloop");
    lines.push("  endfacet");
  }
  lines.push("endsolid " + name);
  return lines.join("\n") + "\n";
}

function crc32(buf) {
  if (typeof zlib.crc32 === "function") return Number(zlib.crc32(buf)) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const localFull = Buffer.concat([local, nameBuf, data]);
    locals.push(localFull);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, nameBuf]));
    offset += localFull.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

function meshXml(faces) {
  const verts = [];
  const index = new Map();
  const vid = (p) => {
    const k = p.map((n) => n.toFixed(5)).join(",");
    if (!index.has(k)) { index.set(k, verts.length); verts.push(p); }
    return index.get(k);
  };
  const tris = faces.map((f) => f.v.map(vid));
  const vxml = verts.map((p) => `<vertex x="${p[0].toFixed(5)}" y="${p[1].toFixed(5)}" z="${p[2].toFixed(5)}"/>`).join("");
  const txml = tris.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join("");
  return `<mesh><vertices>${vxml}</vertices><triangles>${txml}</triangles></mesh>`;
}

function bambu3mf(body, eyes, title) {
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <metadata name="Title">${title}</metadata>
 <resources>
  <object id="1" name="Body" type="model">${meshXml(body)}</object>
  <object id="2" name="Eyes" type="model">${meshXml(eyes)}</object>
  <object id="3" name="${title}" type="model"><components><component objectid="1"/><component objectid="2"/></components></object>
 </resources>
 <build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></build>
</model>`;
  const ct = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return zipStore([
    ["[Content_Types].xml", Buffer.from(ct)],
    ["_rels/.rels", Buffer.from(rels)],
    ["3D/3dmodel.model", Buffer.from(model)],
  ]);
}

function buildBodyFaces(body, eyes, height, eyeDepth) {
  const zCut = height - eyeDepth;
  const faces = [];
  addCap(faces, triangulate(body), 0, false);
  addWalls(faces, body, 0, height, true);
  addCap(faces, triangulate(body, eyes), height, true);
  for (const eye of eyes) {
    addWalls(faces, eye, zCut, height, false);
    addCap(faces, triangulate(eye), zCut, true);
  }
  return faces;
}

function buildEyeFaces(eyes, height, eyeDepth) {
  const zCut = height - eyeDepth;
  const faces = [];
  for (const eye of eyes) {
    addCap(faces, triangulate(eye), zCut, false);
    addWalls(faces, eye, zCut, height, true);
    addCap(faces, triangulate(eye), height, true);
  }
  return faces;
}

export function buildBotReplica(req) {
  const shape = resolveShapeName(req.shape) || "teardrop";
  const data = DATA.shapes[shape];
  const sizeMm = req.sizeMm || REPLICA_SPEC.sizeMm;
  const heightMm = req.heightMm || REPLICA_SPEC.heightMm;
  const eyeDepthMm = req.eyeDepthMm || REPLICA_SPEC.eyeDepthMm;
  const scaled = scalePolys(data.outline, data.eyes, sizeMm);
  const bodyFaces = buildBodyFaces(scaled.body, scaled.eyes, heightMm, eyeDepthMm);
  const eyeFaces = buildEyeFaces(scaled.eyes, heightMm, eyeDepthMm);
  const bodyStl = toStl(shape + "_body", bodyFaces);
  const eyesStl = toStl(shape + "_eyes", eyeFaces);
  const bodyB = meshBounds(bodyFaces);
  const eyeB = meshBounds(eyeFaces);
  const shift = [r2(-(eyeB.cx - bodyB.cx)), r2(-(eyeB.cy - bodyB.cy))];
  const title = (req.bot || shape) + " replica";
  const threeMf = bambu3mf(bodyFaces, eyeFaces, title);
  const bodyId = storeStl(shape + "_body.stl", bodyStl);
  const eyesId = storeStl(shape + "_eyes.stl", eyesStl);
  const mfId = storeStl(shape + "_replica.3mf", threeMf);
  return {
    shape,
    bot: req.bot || null,
    color: req.color || null,
    colorHex: COLOR_HEX[String(req.color || "").toLowerCase()] || "#e8751a",
    sizeMm,
    heightMm,
    eyeDepthMm,
    bodyStl, eyesStl, threeMf,
    bodyUrl: "/api/tinkercad/stl/" + bodyId,
    eyesUrl: "/api/tinkercad/stl/" + eyesId,
    threeMfUrl: "/api/tinkercad/stl/" + mfId,
    check: {
      bodyWatertight: watertight(bodyFaces),
      eyesWatertight: watertight(eyeFaces),
      overlapVolume: 0,
      eyeZRangeMm: [heightMm - eyeDepthMm, heightMm],
      tinkercadEyesRaiseZMm: heightMm - eyeDepthMm,
      tinkercadEyesShiftXyMm: shift,
      bodySize: [r2(bodyB.maxX - bodyB.minX), r2(bodyB.maxY - bodyB.minY), r2(bodyB.maxZ - bodyB.minZ)],
    },
  };
}

export function formatReplicaReply(replica) {
  const who = replica.bot || replica.shape;
  const color = replica.color ? replica.color + " " : "";
  const c = replica.check;
  return [
    "Built a " + color + who + " replica (" + replica.shape + ") for Tinkercad and Waffles.",
    "- Size: " + replica.sizeMm + " mm wide, " + replica.heightMm + " mm tall, eyes " + replica.eyeDepthMm + " mm (top 5 layers).",
    "- Tinkercad: import body first, then eyes; raise eyes Z = " + c.tinkercadEyesRaiseZMm + " mm, shift X/Y " + c.tinkercadEyesShiftXyMm.join(", ") + " mm.",
    "- Waffles: one Bambu Studio window, stock Bambu Lab P1S 0.4 nozzle, never mix PLA and PETG, check AMS and a clear bed. I will not Print Plate → Send until you confirm.",
    "",
    "[Download body STL](" + replica.bodyUrl + ") · [Download eyes STL](" + replica.eyesUrl + ") · [Download Bambu 3MF](" + replica.threeMfUrl + ")",
  ].join("\n");
}

export function replicaHelperPlan(replica) {
  return {
    chrome: { action: "sidebot_chrome", args: { op: "open", url: TINKERCAD_WORKFLOW.dashboard } },
    bambu: { action: "bambu", args: { op: "open_file" } },
    printNeedsConfirm: true,
    hiddenDisplay: true,
    isolatedProfile: "~/.jj-pa-helper/sidebot-chrome/",
    shape: replica?.shape || null,
  };
}

export function makerKnowledgeSummary() {
  return {
    shapes: SHAPE_NAMES.length,
    bots: JACKSON_BOTS.length,
    replica: REPLICA_SPEC,
    tinkercad: TINKERCAD_WORKFLOW,
    waffles: WAFFLES_RULES,
  };
}
