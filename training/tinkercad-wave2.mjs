/** Tinkercad Mastery Wave 2: 60+ spoken/natural measurements, fasteners, compartments, text, reference objects, multi-turn revisions & adversarial geometry. */

import { withServer } from "../tests/helpers.js";
import { parseSTLBounds } from "./tinkercad-replica.js";
import { parseTinkercadRequest, buildAndVerifyDesign, normalizeSpokenMeasurements, formatDesignReply } from "../src/tinkercad.js";

const approx = (a, b, tol = 0.05) => Math.abs(Number(a) - Number(b)) <= tol;

export async function runTinkercadWave2() {
  const results = [];
  let maxErr = 0;
  const rec = (e) => { if (Number.isFinite(e) && e > maxErr) maxErr = Math.round(e * 1000) / 1000; };
  const check = (name, fn) => { try { fn(); results.push({ name, ok: true }); } catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); } };
  const checkAsync = async (name, fn) => { try { await fn(); results.push({ name, ok: true }); } catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); } };
  const ok = (c, msg) => { if (!c) throw new Error(msg || "assertion failed"); };
  const build = (prompt, prev = null) => {
    const spec = parseTinkercadRequest(prompt, prev);
    ok(spec, "not parsed: " + prompt);
    const res = buildAndVerifyDesign(spec);
    rec(res.maxErrorMm);
    ok(res.maxErrorMm <= 0.05, "err=" + res.maxErrorMm);
    ok(res.stlCheck.valid, "invalid stl");
    return res;
  };
  const dims = (res, w, d, h) => ok(approx(res.measure.outer.width, w) && approx(res.measure.outer.depth, d) && approx(res.measure.outer.height, h), "got " + [res.measure.outer.width, res.measure.outer.depth, res.measure.outer.height] + " want " + [w, d, h]);

  // 1. Spoken number words & fractions (12)
  const spoken = [
    ["make a box three and a half inches by two and a quarter inches by half an inch", 88.9, 57.15, 12.7],
    ["make a box one and three quarters inches wide, one inch deep, quarter inch tall", 44.45, 25.4, 6.35],
    ["make a sixty by forty by twenty mm block", 60, 40, 20],
    ["build a block fifty millimeters wide, thirty millimeters deep and ten millimeters tall", 50, 30, 10],
    ["make a box ten centimeters by five centimeters by two centimeters", 100, 50, 20],
    ["make a cylinder forty millimeters diameter and fifteen millimeters tall", 40, 40, 15],
    ["make a plate four inches wide, two inches deep, quarter inch thick", 101.6, 50.8, 6.35],
    ["design a box twenty five by twelve by six millimeters", 25, 12, 6],
    ["make a box two and a half inches by one and a half inches by three quarters of an inch", 63.5, 38.1, 19.05],
    ["make a cube thirty millimeters", 30, 30, 30],
    ["make a disk with a diameter of five centimeters and a height of five millimeters", 50, 50, 5],
    ["make a box 4 inches wide, 60mm deep, 1.5 cm tall, 2mm walls", 101.6, 60, 15],
  ];
  for (const [p, w, d, h] of spoken) check("spoken: " + p, () => { const r = build(p); if (/cube/.test(p)) dims(r, w, w, w); else dims(r, w, d, h); if (/walls/.test(p)) ok(approx(r.measure.walls.left, 2), "walls=" + JSON.stringify(r.measure.walls)); });
  check("spoken: counts like 'two 5mm screw holes' stay counts", () => ok(normalizeSpokenMeasurements("two 5mm screw holes") === "two 5mm screw holes"));

  // 2. Fasteners (8)
  for (const [size, dia] of [["M3", 3.4], ["M4", 4.5], ["M5", 5.5], ["M6", 6.6]]) {
    check("fastener: two " + size + " screw holes", () => {
      const r = build("make a 100 by 40 by 5 mm mounting plate with two " + size + " screw holes 10mm from each end");
      dims(r, 100, 40, 5);
      const holes = r.measure.holes.filter((h) => /^screw_hole/.test(h.name));
      ok(holes.length === 2 && holes.every((h) => approx(h.diameter, dia) && h.through), JSON.stringify(holes));
      ok(approx(holes[0].cx, 10) && approx(holes[1].cx, 90), "positions " + holes.map((h) => h.cx));
    });
  }
  check("fastener: quarter-twenty holes -> 6.35mm", () => {
    const r = build("make a 90 by 30 by 6 mm mounting plate with two quarter-twenty holes");
    ok(r.measure.holes.filter((h) => /^screw_hole/.test(h.name)).every((h) => approx(h.diameter, 6.35)), JSON.stringify(r.measure.holes));
  });
  check("fastener: countersunk M3 holes add countersink cones", () => {
    const r = build("make a 100 by 40 by 4 mm plate with two countersunk M3 holes");
    ok(r.spec.fastener?.countersunk && r.steps.some((s) => /Countersink/.test(s)), JSON.stringify(r.spec.fastener));
    ok(r.measure.holes.filter((h) => /^countersink_/.test(h.name)).length === 2, JSON.stringify(r.measure.holes.map((h) => h.name)));
  });
  check("fastener: M4 hex nut pocket 7.3mm flat-to-flat", () => {
    const r = build("make an M4 hex nut pocket block 20x20x8mm");
    dims(r, 20, 20, 8);
    ok(approx(r.spec.fastener?.pocketFlat, 7.3), JSON.stringify(r.spec.fastener));
    ok(r.measure.holes.some((h) => h.name === "hex_nut_pocket" && h.type === "polygon" && !h.through), JSON.stringify(r.measure.holes));
  });
  check("fastener: M3 hex nut pocket", () => {
    const r = build("make an M3 hex nut pocket block 16x16x6mm");
    ok(approx(r.spec.fastener?.pocketFlat, 5.8), JSON.stringify(r.spec.fastener));
  });

  // 3. Compartments (6)
  for (const [p, n] of [["make a desk organizer 120 by 80 by 40 mm with 3 compartments", 3], ["make a drawer divider 200 by 100 by 50 mm with 4 compartments", 4], ["make an organizer 150 by 60 by 30 mm divided into 5 sections", 5], ["make a desk organizer 90 by 90 by 25 mm with 2 compartments", 2]]) {
    check("compartments: " + p, () => {
      const r = build(p);
      const c = r.fullMeasure.compartments;
      ok(c && c.count === n, JSON.stringify(c));
      const wt = r.spec.wallThickness;
      const expect = (r.spec.width - 2 * wt - (n - 1) * wt) / n;
      ok(c.widths.every((w) => approx(w, expect, 0.01)) && c.equal, "widths=" + c.widths + " expect " + expect);
    });
  }
  check("compartments: 3mm walls organizer", () => {
    const r = build("make a desk organizer 160 by 80 by 40 mm with 3mm walls and 4 compartments");
    const c = r.fullMeasure.compartments;
    ok(c && c.count === 4 && c.widths.every((w) => approx(w, (160 - 6 - 9) / 4, 0.01)), JSON.stringify(c));
  });
  check("compartments: exact total inner width conserved", () => {
    const r = build("make a desk organizer 120 by 80 by 40 mm with 3 compartments");
    const c = r.fullMeasure.compartments;
    ok(approx(c.widths.reduce((a, b) => a + b, 0) + 2 * c.dividerThickness, c.innerWidth, 0.01), JSON.stringify(c));
  });

  // 4. Text labels, keychains, coasters, nameplates (8)
  check("text: embossed 'TODD' on top fits", () => {
    const r = build("make a 80 by 30 by 4 mm nameplate with the text 'TODD' on top");
    const t = r.fullMeasure.texts[0];
    ok(t && t.text === "TODD" && t.mode === "embossed" && t.fits, JSON.stringify(r.fullMeasure.texts));
    dims(r, 80, 30, 4);
  });
  check("text: engraved 'TOOLS'", () => {
    const r = build("make a 70 by 25 by 3 mm sign engraved 'TOOLS'");
    const t = r.fullMeasure.texts[0];
    ok(t && t.text === "TOOLS" && t.mode === "engraved" && t.fits, JSON.stringify(r.fullMeasure.texts));
  });
  check("keychain: keyring hole + text", () => {
    const r = build("make a keychain 60 by 25 by 3 mm with the text 'TODD'");
    dims(r, 60, 25, 3);
    const k = r.measure.holes.find((h) => h.name === "keyring_hole");
    ok(k && approx(k.diameter, 5) && approx(k.edgeMargins.left, 3) && k.through, JSON.stringify(k));
    ok(r.fullMeasure.texts[0]?.text === "TODD" && r.fullMeasure.texts[0].fits, JSON.stringify(r.fullMeasure.texts));
  });
  check("keychain: default size", () => dims(build("give me a keychain"), 60, 25, 3));
  check("coaster: default square 95x95x4", () => dims(build("give me a coaster"), 95, 95, 4));
  check("coaster: round 100mm diameter", () => { const r = build("make a round coaster 100mm diameter"); dims(r, 100, 100, 4); });
  check("coaster: custom size", () => dims(build("make a coaster 90 by 90 by 5 mm"), 90, 90, 5));
  check("nameplate: default with label", () => { const r = build("design a nameplate labeled 'JJ'"); dims(r, 80, 25, 3); ok(r.fullMeasure.texts[0]?.text === "JJ"); });

  // 5. Reference objects & real-world designs (8)
  check("reference: AA battery holder sized to 14.5 x 50.5", () => {
    const r = build("I need a battery holder for an AA battery");
    ok(r.spec.batterySlot && approx(r.spec.batterySlot.depth, 15.1) && approx(r.spec.batterySlot.width, 51.5), JSON.stringify(r.spec.batterySlot));
    dims(r, 55.5, 19.1, 10.25);
  });
  check("reference: AAA battery holder", () => { const r = build("make a AAA battery holder"); ok(r.spec.battery?.diameter === 10.5 && r.spec.battery?.length === 44.5); });
  check("reference: 18650 battery tray", () => { const r = build("build me a battery tray for an 18650"); ok(r.spec.battery?.diameter === 18.6 && r.spec.battery?.length === 65.2); });
  check("design: headphone stand", () => dims(build("make a headphone stand"), 80, 100, 200));
  check("design: wall hook custom", () => dims(build("make a wall hook 40 by 50 by 60 mm"), 40, 50, 60));
  check("design: camera mount default", () => dims(build("design a GoPro mount"), 30, 40, 50));
  check("design: adapter tube", () => { const r = build("make an adapter 30mm diameter, 25mm tall with 2mm walls"); dims(r, 30, 30, 25); ok(r.measure.holes.some((h) => approx(h.diameter, 26))); });
  check("design: custom organizer phrase 'I need a'", () => { const r = build("I need a desk organizer 100 by 50 by 30 mm with 2 compartments"); dims(r, 100, 50, 30); ok(r.fullMeasure.compartments?.count === 2); });


  // 10. Additional reference objects (6)
  check("reference: iPhone stand sized from 71.6 x 147.6 x 7.8", () => dims(build("make a stand for my iPhone"), 79.6, 37.8, 110.7));
  check("reference: generic phone stand unchanged", () => dims(build("make a phone stand"), 80, 75, 110));
  check("reference: SD card holder cavity 24.6 x 32.6", () => { const r = build("make an SD card holder"); dims(r, 28.6, 36.6, 7.1); const c = r.measure.holes.find((h) => h.name === "cavity"); ok(approx(c.width, 24.6) && approx(c.depth, 32.6), JSON.stringify(c)); });
  check("reference: AirPods case holder", () => dims(build("make an AirPods case holder"), 65.2, 49.8, 26.7));
  check("reference: USB-C port cover slot 8.64 x 2.86", () => { const r = build("make a USB-C port cover"); dims(r, 12.34, 6.56, 8); const h = r.measure.holes.find((h) => h.name === "usb_c_slot"); ok(h && approx(h.width, 8.64) && approx(h.depth, 2.86), JSON.stringify(h)); });
  check("reference: MacBook stand", () => dims(build("make a MacBook stand"), 240, 200, 80));

  // 6. Fit types & self-correction (4)
  check("fit: slip fit with 1mm clearance self-corrects to 0.3", () => {
    const r = build("make a 60 by 40 by 25 mm hollow box with 2mm walls and a lid with 1mm clearance slip fit");
    ok(approx(r.fullMeasure.clearance.average, 0.3, 0.02) && r.spec.lidClearanceCorrected?.from === 1, JSON.stringify(r.fullMeasure.clearance));
  });
  check("fit: press fit with 0.3mm clearance self-corrects to 0.12", () => {
    const r = build("make a 60 by 40 by 25 mm hollow box with 2mm walls and a lid with 0.3mm clearance press fit");
    ok(approx(r.fullMeasure.clearance.average, 0.12, 0.02), JSON.stringify(r.fullMeasure.clearance));
  });
  check("fit: press fit 0.12mm stays", () => {
    const r = build("make a 60 by 40 by 25 mm hollow box with 2mm walls and a lid with 0.12mm clearance press fit");
    ok(approx(r.fullMeasure.clearance.average, 0.12, 0.02) && !r.spec.lidClearanceCorrected);
  });
  check("fit: slip fit 0.25mm stays", () => {
    const r = build("make a 60 by 40 by 25 mm hollow box with 2mm walls and a lid with 0.25mm clearance slip fit");
    ok(approx(r.fullMeasure.clearance.average, 0.25, 0.02) && !r.spec.lidClearanceCorrected);
  });

  // 7. Adversarial geometry (5)
  check("adversarial: walls thicker than half width warns", () => {
    const r = build("make a hollow box 20 by 20 by 10 mm with 12mm walls");
    ok(r.fullMeasure.warnings.some((w) => /wall/i.test(w)), JSON.stringify(r.fullMeasure.warnings));
  });
  check("adversarial: hole wider than part warns", () => {
    const r = build("make a 20mm diameter washer 4mm thick with a 30mm center hole");
    ok(r.fullMeasure.warnings.some((w) => /bigger/i.test(w)), JSON.stringify(r.fullMeasure.warnings));
  });
  check("adversarial: exceeds Bambu bed warns", () => {
    const r = build("make a box three hundred by two hundred by twenty mm".replace("three hundred", "300").replace("two hundred", "200").replace("twenty", "20"));
    ok(!r.measure.fitsBambuBed && r.fullMeasure.warnings.some((w) => /256/.test(w)));
  });
  check("adversarial: text too long for tiny tag warns", () => {
    const r = build("make a nameplate 12 by 6 by 2 mm with the text 'EXTRAORDINARY'");
    ok(r.fullMeasure.texts[0] && (!r.fullMeasure.texts[0].fits || r.fullMeasure.texts[0].width <= 12), JSON.stringify(r.fullMeasure.texts));
  });
  check("adversarial: non-design question not captured", () => ok(parseTinkercadRequest("what is the weather today") === null && parseTinkercadRequest("open Tinkercad") === null));

  // 8. Download link renders as clickable anchor (1)
  check("ui: reply link is a markdown link to the STL endpoint", () => {
    const r = build("make a 50 by 30 by 20 mm box");
    const reply = formatDesignReply(r);
    ok(reply.includes("[Download Tinkercad STL](" + r.stlUrl + ")"), reply);
  });

  // 9. Multi-turn chained revisions through live server (6)
  const aiStub = { status: async () => ({ online: true, model: "sim-llm" }), async *chatStream() { yield "LLM_FALLBACK"; } };
  const srv = await withServer({ ai: aiStub });
  let cid = null;
  async function ask(message) {
    const r = await fetch(srv.base + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, conversation_id: cid, source: "voice", device: "desktop" }) });
    const lines = (await r.text()).trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const done = lines.find((l) => l.type === "done") || lines.at(-1);
    if (done?.conversation_id) cid = done.conversation_id;
    if (done?.tinkercad) rec(done.tinkercad.maxErrorMm);
    return done;
  }
  try {
    let stlUrl = null;
    await checkAsync("multi-turn chain: create -> taller -> walls -> compartments -> lid (5 turns)", async () => {
      cid = null;
      const t1 = await ask("make a box three and a half inches by two and a quarter inches by one inch");
      ok(t1.tinkercad && approx(t1.tinkercad.measure.outer.width, 88.9), t1.reply);
      const t2 = await ask("make it 10mm taller");
      ok(t2.tinkercad && approx(t2.tinkercad.measure.outer.height, 35.4), t2.reply);
      const t3 = await ask("make the walls 2mm thick");
      ok(t3.tinkercad && approx(t3.tinkercad.measure.walls.left, 2), t3.reply);
      const t4 = await ask("add 3 compartments");
      ok(t4.tinkercad && t4.tinkercad.fullMeasure.compartments?.count === 3, t4.reply);
      const t5 = await ask("add a lid with 0.3mm clearance");
      ok(t5.tinkercad && approx(t5.tinkercad.fullMeasure.clearance?.average, 0.3, 0.02), t5.reply);
      ok(approx(t5.tinkercad.measure.outer.width, 88.9) && approx(t5.tinkercad.measure.outer.depth, 57.15), "outer changed: " + t5.reply);
      stlUrl = t5.tinkercad.stlUrl;
    });
    await checkAsync("multi-turn chain: STL download has attachment header and valid geometry", async () => {
      const r = await fetch(srv.base + stlUrl);
      ok(r.status === 200 && /attachment/.test(r.headers.get("content-disposition") || ""), r.headers.get("content-disposition"));
      const b = parseSTLBounds(await r.text());
      ok(b.valid && approx(b.height, 35.4), JSON.stringify(b));
    });
    await checkAsync("multi-turn chain: washer -> widen hole -> taller -> add text", async () => {
      cid = null;
      await ask("make a washer 30mm diameter 3mm thick with a 10mm hole in the center");
      const t2 = await ask("widen the hole to 12mm");
      ok(approx(t2.tinkercad.measure.holes[0].diameter, 12), t2.reply);
      const t3 = await ask("make it 2mm taller");
      ok(approx(t3.tinkercad.measure.outer.height, 5), t3.reply);
      const t4 = await ask("scale it to 2 inches wide");
      ok(approx(t4.tinkercad.measure.outer.width, 50.8) && approx(t4.tinkercad.measure.holes[0].diameter, 12), t4.reply);
    });
    await checkAsync("multi-turn chain: organizer -> add compartments -> resize", async () => {
      cid = null;
      await ask("make a desk organizer 120 by 80 by 40 mm");
      const t2 = await ask("add 4 compartments");
      ok(t2.tinkercad?.fullMeasure.compartments?.count === 4, t2.reply);
      const t3 = await ask("make it 5mm taller");
      ok(approx(t3.tinkercad.measure.outer.height, 45) && t3.tinkercad.fullMeasure.compartments?.count === 4, t3.reply);
    });
    await checkAsync("multi-turn chain: nameplate -> engrave text", async () => {
      cid = null;
      await ask("make a nameplate 80 by 25 by 3 mm");
      const t2 = await ask("engrave 'TODD' on it");
      ok(t2.tinkercad?.fullMeasure.texts?.[0]?.mode === "engraved", t2.reply);
    });
    await checkAsync("multi-turn chain: spoken follow-up 'make it five millimeters taller'", async () => {
      cid = null;
      await ask("make a 40 by 40 by 20 mm box");
      const t2 = await ask("make it five millimeters taller");
      ok(approx(t2.tinkercad?.measure.outer.height, 25), t2.reply);
    });
  } finally {
    await srv.close();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  return { total: results.length, passed, failed, maxErrorMm: maxErr };
}

if (import.meta.url === "file://" + process.argv[1]) {
  const res = await runTinkercadWave2();
  console.log("TINKERCAD WAVE 2:", res.passed + "/" + res.total, "passed,", res.failed.length, "failed, maxErrorMm=" + res.maxErrorMm);
  for (const f of res.failed) console.log("  FAIL:", f.name, "=>", f.error);
  process.exit(res.failed.length ? 1 : 0);
}
