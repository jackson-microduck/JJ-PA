/** Progressive Tinkercad Measurement Training Harness: 68 challenges across Replica, Units, Fractions, Enclosures, Lids, Holes, Multi-Turn Edits & STL Verification. */

import { withServer } from "../tests/helpers.js";
import { TinkercadWorkspace, parseSTLBounds, PRIMITIVES } from "./tinkercad-replica.js";
import { parseTinkercadRequest, buildAndVerifyDesign, toMm } from "../src/tinkercad.js";

const approx = (a, b, tol = 0.05) => Math.abs(Number(a) - Number(b)) <= tol;

export async function runTinkercadTraining() {
  const results = [];
  let maxErr = 0;
  const recordErr = (e) => { if (Number.isFinite(e) && e > maxErr) maxErr = Math.round(e * 1000) / 1000; };
  const check = (name, fn) => {
    try { fn(); results.push({ name, ok: true }); }
    catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); }
  };
  const checkAsync = async (name, fn) => {
    try { await fn(); results.push({ name, ok: true }); }
    catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); }
  };
  const ok = (c, msg) => { if (!c) throw new Error(msg || "assertion failed"); };

  // ---- 1. Direct Tinkercad Replica Workspace & Ruler Tests (10) ----
  check("replica: all 11 Tinkercad primitives available", () => {
    ok(PRIMITIVES.length === 11);
    const ws = new TinkercadWorkspace();
    for (const p of PRIMITIVES) ws.add(p, { width: 20, depth: 20, height: 10 });
    ok(ws.shapes.length === 11);
  });
  check("replica: dropToWorkplane (D key) sets Z=0", () => {
    const ws = new TinkercadWorkspace();
    const b = ws.add("box", { width: 30, depth: 20, height: 15, z: 12 });
    ok(!ws.measure().onWorkplane);
    ws.dropToWorkplane(b);
    ok(ws.measure().onWorkplane && ws.measure().outer.minZ === 0);
  });
  check("replica: align (L key) min/center/max on X and Y", () => {
    const ws = new TinkercadWorkspace();
    const a = ws.add("box", { width: 60, depth: 40, height: 10, x: 0, y: 0 });
    const h = ws.add("cylinder", { hole: true, diameter: 10, height: 12, x: 0, y: 0, z: -1 });
    ws.align([a, h], "x", "center");
    ws.align([a, h], "y", "center");
    const m = ws.measure();
    ok(m.holes[0].centeredX && m.holes[0].centeredY && approx(m.holes[0].cx, 30) && approx(m.holes[0].cy, 20));
  });
  check("replica: rotate 90deg swaps width and depth", () => {
    const ws = new TinkercadWorkspace();
    const b = ws.add("box", { width: 50, depth: 20, height: 10 });
    ws.rotate(b, 0, 0, 90);
    const m = ws.measure();
    ok(approx(m.outer.width, 20) && approx(m.outer.depth, 50));
  });
  check("replica: duplicate + move + group (Ctrl+G)", () => {
    const ws = new TinkercadWorkspace();
    const b1 = ws.add("box", { width: 20, depth: 20, height: 10 });
    const b2 = ws.duplicate(b1);
    ws.move(b2, 20, 0, 0);
    ws.group([b1, b2], "double");
    const m = ws.measure();
    ok(approx(m.outer.width, 40) && m.groupCount === 1);
  });
  check("replica: mirror flips orientation cleanly", () => {
    const ws = new TinkercadWorkspace();
    const w = ws.add("wedge", { width: 25, depth: 15, height: 10 });
    ws.mirror(w, "x");
    ok(w.rx === 180);
  });
  check("replica: Ruler reports mm, cm, and inches accurately", () => {
    const ws = new TinkercadWorkspace();
    ws.add("box", { width: 25.4, depth: 50.8, height: 10 });
    const m = ws.measure();
    ok(approx(m.inches.width, 1.0, 0.01) && approx(m.inches.depth, 2.0, 0.01) && approx(m.cm.height, 1.0, 0.01));
  });
  check("replica: unit converter handles mm, cm, in, fractions & mixed fractions", () => {
    ok(approx(toMm("1/2", "in"), 12.7));
    ok(approx(toMm("3/4", "inch"), 19.05));
    ok(approx(toMm("1 1/4", "inches"), 31.75));
    ok(approx(toMm("2.5", "cm"), 25));
    ok(approx(toMm("45", "mm"), 45));
  });
  check("replica: STL export produces valid ASCII STL matching bounding box", () => {
    const ws = new TinkercadWorkspace();
    ws.add("box", { width: 42, depth: 28, height: 14 });
    const { stl, triangles } = ws.exportSTL("test_box");
    const p = parseSTLBounds(stl);
    ok(p.valid && triangles === 12 && approx(p.width, 42) && approx(p.depth, 28) && approx(p.height, 14));
  });
  check("replica: snapGrid configurable to 1.0, 0.5, 0.25, 0.1 mm", () => {
    const ws = new TinkercadWorkspace({ snapGrid: 0.5 });
    ok(ws.snapGrid === 0.5);
    ws.setSnapGrid(0.25);
    ok(ws.snapGrid === 0.25);
  });

  // ---- 2. Solid Primitives, Metric/Imperial & Fractions (16) ----
  const basicCases = [
    ["make me a 50 by 30 by 20 mm box", 50, 30, 20, "box"],
    ["build a 100x50x15mm block", 100, 50, 15, "box"],
    ["design a box 80mm wide, 110mm tall, 75mm deep", 80, 75, 110, "box"],
    ["create a 5 by 3 by 2 cm box", 50, 30, 20, "box"],
    ["make a 2 by 1.5 by 1 inches block", 50.8, 38.1, 25.4, "box"],
    ['build a 1 1/2" by 1" by 1/2" plate', 38.1, 25.4, 12.7, "box"],
    ["make a box 1 1/4 inches wide, 3/4 inch deep, 1/2 inch tall", 31.75, 19.05, 12.7, "box"],
    ["make a 2.5 cm wide, 4 cm deep, 1.5 cm tall block", 25, 40, 15, "box"],
    ["create a 40mm diameter, 15mm tall cylinder", 40, 40, 15, "cylinder"],
    ["make a cylinder with radius 12mm and height 30mm", 24, 24, 30, "cylinder"],
    ["build a 1 inch diameter, 2 inches tall rod", 25.4, 25.4, 50.8, "cylinder"],
    ["make a 60mm diameter disc 5mm thick", 60, 60, 5, "cylinder"],
    ["create a 25mm sphere", 25, 25, 25, "sphere"],
    ["make a 30mm diameter cone 40mm tall", 30, 30, 40, "cone"],
    ["build a 40 by 40 by 35 mm pyramid", 40, 40, 35, "pyramid"],
    ["make a 50 by 50 by 10 mm box with a 10mm hole in the center", 50, 50, 10, "box"],
  ];
  for (const [prompt, w, d, h, kind] of basicCases) {
    check("basic: " + prompt, () => {
      const spec = parseTinkercadRequest(prompt);
      ok(spec && spec.kind === kind, "spec=" + JSON.stringify(spec));
      const res = buildAndVerifyDesign(spec);
      recordErr(res.maxErrorMm);
      ok(res.maxErrorMm <= 0.05, "err=" + res.maxErrorMm);
      ok(approx(res.measure.outer.width, w) && approx(res.measure.outer.depth, d) && approx(res.measure.outer.height, h),
        "got " + JSON.stringify(res.measure.outer));
      ok(res.stlCheck.valid && approx(res.stlCheck.width, w) && approx(res.stlCheck.depth, d) && approx(res.stlCheck.height, h),
        "stl mismatch: " + JSON.stringify(res.stlCheck));
    });
  }

  // ---- 3. Hollow Boxes, Enclosures, Trays & Lids with Clearance (10) ----
  const hollowCases = [
    ["make a hollow box 80 by 60 by 40 mm with 2mm walls", 80, 60, 40, 2, 2, null],
    ["build an enclosure 100 by 70 by 35 mm with 2.5mm walls and 3mm bottom", 100, 70, 35, 2.5, 3, null],
    ["design a tray 120 by 80 by 20 mm with 3mm walls", 120, 80, 20, 3, 3, null],
    ["make a 60 by 40 by 25 mm box with 2mm walls and a lid with 0.3mm clearance", 60, 40, 25, 2, 2, 0.3],
    ["create an enclosure 90 by 50 by 30 mm with 2.5mm walls and a lid with 0.25mm clearance", 90, 50, 30, 2.5, 2.5, 0.25],
    ["make a 3 by 2 by 1.5 inches enclosure with 2mm walls and a lid with 0.35mm clearance", 76.2, 50.8, 38.1, 2, 2, 0.35],
    ["build a 50 by 50 by 50 mm hollow box with 3mm walls and 4mm floor", 50, 50, 50, 3, 4, null],
    ["make a case 70 by 45 by 20 mm with wall thickness 1.6mm", 70, 45, 20, 1.6, 1.6, null],
    ["design a 10 by 6 by 4 cm tray with 2mm walls", 100, 60, 40, 2, 2, null],
    ["create a 40 by 40 by 20 mm enclosure with 2mm walls and a lid", 40, 40, 20, 2, 2, 0.3],
  ];
  for (const [prompt, w, d, h, wt, bt, clr] of hollowCases) {
    check("hollow: " + prompt, () => {
      const spec = parseTinkercadRequest(prompt);
      ok(spec && spec.kind === "hollow_box", "spec=" + JSON.stringify(spec));
      const res = buildAndVerifyDesign(spec);
      recordErr(res.maxErrorMm);
      ok(res.maxErrorMm <= 0.05, "err=" + res.maxErrorMm);
      ok(approx(res.measure.outer.width, w) && approx(res.measure.outer.depth, d) && approx(res.measure.outer.height, h), "outer=" + JSON.stringify(res.measure.outer));
      ok(approx(res.measure.walls.left, wt) && approx(res.measure.walls.right, wt) && approx(res.measure.walls.bottom, bt), "walls=" + JSON.stringify(res.measure.walls));
      if (clr != null) {
        ok(res.fullMeasure.clearance && approx(res.fullMeasure.clearance.average, clr, 0.02) && res.fullMeasure.clearance.printableFit,
          "clearance=" + JSON.stringify(res.fullMeasure.clearance));
      }
      ok(res.stlCheck.valid && res.triangles >= 40, "stl=" + JSON.stringify(res.stlCheck));
    });
  }

  // ---- 4. Washers, Rings, Tubes, Spacers (8) ----
  const tubeCases = [
    ["make a 30mm diameter washer 3mm thick with a 10mm hole in the center", 30, 3, 10],
    ["build a 20mm outer diameter spacer 12mm tall with an 8mm center hole", 20, 12, 8],
    ["create a 40mm diameter tube 50mm tall with 3mm walls", 40, 50, 34],
    ["make a 25mm diameter ring 5mm tall with inner diameter 15mm", 25, 5, 15],
    ["design a 1 inch diameter washer 2mm thick with a 1/2 inch center hole", 25.4, 2, 12.7],
    ["make a 50mm diameter tube 20mm tall with 2.5mm walls", 50, 20, 45],
    ["build a 16mm diameter spacer 10mm tall with a 5mm bore", 16, 10, 5],
    ["create a 36mm diameter cylinder 18mm tall with a 12mm through hole", 36, 18, 12],
  ];
  for (const [prompt, od, h, id] of tubeCases) {
    check("tube: " + prompt, () => {
      const spec = parseTinkercadRequest(prompt);
      ok(spec && (spec.kind === "tube" || spec.kind === "cylinder"), "spec=" + JSON.stringify(spec));
      const res = buildAndVerifyDesign(spec);
      recordErr(res.maxErrorMm);
      ok(res.maxErrorMm <= 0.05 && approx(res.measure.outer.width, od) && approx(res.measure.outer.height, h), "outer=" + JSON.stringify(res.measure.outer));
      ok(res.measure.holes.length === 1 && approx(res.measure.holes[0].diameter, id) && res.measure.holes[0].centeredX && res.measure.holes[0].centeredY && res.measure.holes[0].through,
        "hole=" + JSON.stringify(res.measure.holes));
      ok(res.stlCheck.valid, "invalid stl");
    });
  }

  // ---- 5. Mounting Plates, L-Brackets, Phone Stands & Cable Organizers (10) ----
  check("plate: two 5mm screw holes 10mm from each end", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 100 by 40 by 4 mm mounting plate with two 5mm screw holes 10mm from each end"));
    ok(approx(res.measure.outer.width, 100) && approx(res.measure.outer.depth, 40) && approx(res.measure.outer.height, 4));
    ok(res.measure.holes.length === 2 && approx(res.measure.holes[0].cx, 10) && approx(res.measure.holes[1].cx, 90) && approx(res.measure.holes[0].diameter, 5));
  });
  check("plate: four 4mm mounting holes 8mm from edges", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("build an 80 by 60 by 5 mm plate with 4 4mm mounting holes 8mm from edges"));
    ok(res.measure.holes.length === 4 && res.measure.holes.every((h) => approx(h.diameter, 4) && h.through));
  });
  check("l-bracket: 50x40x50 mm with 4mm walls", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("design a 50 by 40 by 50 mm L-bracket with 4mm walls"));
    ok(res.spec.kind === "l_bracket" && approx(res.measure.outer.width, 50) && approx(res.measure.outer.depth, 40) && approx(res.measure.outer.height, 50));
  });
  check("l-bracket: with screw hole", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 40 by 40 by 40 mm L-bracket with two 5mm screw holes 10mm from each end"));
    ok(res.spec.kind === "l_bracket" && res.measure.holes.length >= 1 && approx(res.measure.holes[0].diameter, 5));
  });
  check("phone stand: 80mm wide, 110mm tall, 75mm deep with 12mm cable slot", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a phone stand 80mm wide, 110mm tall, 75mm deep with a cable slot 12mm wide"));
    ok(res.spec.kind === "phone_stand" && approx(res.measure.outer.width, 80) && approx(res.measure.outer.depth, 75) && approx(res.measure.outer.height, 110));
    ok(res.measure.holes.some((h) => h.name === "cable_slot" && approx(h.width, 12) && h.centeredX));
  });
  check("phone stand: default dimensions when brief", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make me a 3D print phone stand with a 14mm cable slot"));
    ok(res.spec.kind === "phone_stand" && res.measure.holes.some((h) => approx(h.width, 14)));
  });
  check("cable organizer: 90 by 25 by 15 mm with 5 cable slots", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("build a 90 by 25 by 15 mm cable organizer with 5 cable slots"));
    ok(res.spec.kind === "cable_organizer" && res.measure.holes.length === 5 && approx(res.measure.outer.width, 90));
  });
  check("cable comb: 120mm wide with 6 slots", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("create a cable comb 120mm wide, 30mm deep, 18mm tall with 6 slots"));
    ok(res.spec.kind === "cable_organizer" && res.measure.holes.length === 6 && approx(res.measure.outer.width, 120));
  });
  check("plate: inch dimensions with screw holes", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 4 by 2 by 1/4 inches mounting plate with two 5mm screw holes 10mm from each end"));
    ok(approx(res.measure.outer.width, 101.6) && approx(res.measure.outer.depth, 50.8) && approx(res.measure.outer.height, 6.35));
  });
  check("box: with centered 15mm through hole", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("create a 60 by 60 by 12 mm block with a 15mm center hole"));
    ok(res.measure.holes.length === 1 && approx(res.measure.holes[0].diameter, 15) && res.measure.holes[0].centeredX && res.measure.holes[0].through);
  });

  // ---- 6. Live JJ-PA Server Multi-Turn Measurement Edits + STL Endpoint Verification (8) ----
  const aiStub = { status: async () => ({ online: true, model: "sim-llm" }), async *chatStream() { yield "LLM_FALLBACK"; } };
  const srv = await withServer({ ai: aiStub });
  let cid = null;
  async function ask(message) {
    const r = await fetch(srv.base + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, conversation_id: cid, source: "text", device: "desktop" }),
    });
    const raw = await r.text();
    const lines = raw.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const done = lines.find((l) => l.type === "done") || lines.at(-1);
    if (done?.conversation_id) cid = done.conversation_id;
    return done;
  }

  try {
    let lastStlUrl = null;
    await checkAsync("live multi-turn 1: initial 60x40x20mm box", async () => {
      const d = await ask("make me a 60 by 40 by 20 mm box in Tinkercad");
      ok(d.tinkercad && approx(d.tinkercad.measure.outer.width, 60) && approx(d.tinkercad.measure.outer.height, 20), d.reply);
      lastStlUrl = d.tinkercad.stlUrl;
    });
    await checkAsync("live multi-turn 2: 'make it 10mm taller'", async () => {
      const d = await ask("make it 10mm taller");
      ok(d.tinkercad && approx(d.tinkercad.measure.outer.height, 30) && approx(d.tinkercad.measure.outer.width, 60), d.reply);
    });
    await checkAsync("live multi-turn 3: 'make the walls 3mm thick'", async () => {
      const d = await ask("make the walls 3mm thick");
      ok(d.tinkercad && approx(d.tinkercad.measure.walls.left, 3), d.reply);
    });
    await checkAsync("live multi-turn 4: 'add a lid with 0.3mm clearance'", async () => {
      const d = await ask("add a lid with 0.3mm clearance");
      ok(d.tinkercad && d.tinkercad.fullMeasure.clearance && approx(d.tinkercad.fullMeasure.clearance.average, 0.3, 0.02), d.reply);
      lastStlUrl = d.tinkercad.stlUrl;
    });
    await checkAsync("live STL download endpoint returns valid ASCII STL with exact dims", async () => {
      ok(lastStlUrl && lastStlUrl.startsWith("/api/tinkercad/stl/"));
      const r = await fetch(srv.base + lastStlUrl);
      ok(r.status === 200 && (r.headers.get("content-type") || "").toLowerCase().includes("model/stl"));
      const stl = await r.text();
      const b = parseSTLBounds(stl);
      ok(b.valid && b.facets >= 40 && approx(b.height, 30), "stl=" + JSON.stringify(b));
    });
    await checkAsync("live multi-turn 5: cylinder -> 'widen the hole to 12mm'", async () => {
      cid = null;
      await ask("build a 40mm diameter washer 5mm thick with an 8mm center hole");
      const d2 = await ask("widen the hole to 12mm");
      ok(d2.tinkercad && approx(d2.tinkercad.measure.holes[0].diameter, 12), d2.reply);
    });
    await checkAsync("live multi-turn 6: 'scale it to 2 inches wide'", async () => {
      cid = null;
      await ask("make a 25.4 by 25.4 by 12.7 mm block");
      const d2 = await ask("scale it to 2 inches wide");
      ok(d2.tinkercad && approx(d2.tinkercad.measure.outer.width, 50.8) && approx(d2.tinkercad.measure.outer.height, 25.4), d2.reply);
    });
    await checkAsync("live non-CAD question still routes normally to AI", async () => {
      cid = null;
      const d = await ask("what is photosynthesis?");
      ok(d.reply === "LLM_FALLBACK" && !d.tinkercad, d.reply);
    });
  } finally {
    await srv.close();
  }

  // ---- 7. Printability & Unprintable-Dimension Warnings (6) ----
  check("warn: thin wall < 0.8mm triggers warning", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a hollow box 40 by 40 by 20 mm with 0.5mm walls"));
    ok(res.fullMeasure.warnings.some((w) => /0.8mm/i.test(w)), "warnings=" + JSON.stringify(res.fullMeasure.warnings));
  });
  check("warn: hole bigger than outer part triggers warning", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 20mm diameter washer 4mm thick with a 25mm center hole"));
    ok(res.fullMeasure.warnings.some((w) => /bigger/i.test(w)), "warnings=" + JSON.stringify(res.fullMeasure.warnings));
  });
  check("warn: part exceeding 256mm Bambu bed triggers warning", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 300 by 200 by 20 mm box"));
    ok(!res.measure.fitsBambuBed && res.fullMeasure.warnings.some((w) => /256/i.test(w)), "warnings=" + JSON.stringify(res.fullMeasure.warnings));
  });
  check("warn: tight 0.05mm lid clearance triggers tolerance warning", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 60 by 40 by 25 mm hollow box with 2mm walls and a lid with 0.05mm clearance"));
    ok(res.fullMeasure.warnings.some((w) => /tolerance|clearance/i.test(w)), "warnings=" + JSON.stringify(res.fullMeasure.warnings));
  });
  check("warn: loose 1.0mm lid clearance triggers tolerance warning", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make a 60 by 40 by 25 mm hollow box with 2mm walls and a lid with 1mm clearance"));
    ok(res.fullMeasure.warnings.some((w) => /tolerance|clearance/i.test(w)), "warnings=" + JSON.stringify(res.fullMeasure.warnings));
  });
  check("valid: standard 80x60x40mm enclosure has zero warnings & fits Bambu bed", () => {
    const res = buildAndVerifyDesign(parseTinkercadRequest("make an enclosure 80 by 60 by 40 mm with 2.5mm walls and a lid with 0.3mm clearance"));
    ok(res.measure.fitsBambuBed && res.fullMeasure.warnings.length === 0, "warnings=" + JSON.stringify(res.fullMeasure.warnings));
  });

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  return { total: results.length, passed, failed, maxErrorMm: maxErr };
}

if (import.meta.url === "file://" + process.argv[1]) {
  const res = await runTinkercadTraining();
  console.log("TINKERCAD TRAINING:", res.passed + "/" + res.total, "passed,", res.failed.length, "failed, maxErrorMm=" + res.maxErrorMm);
  for (const f of res.failed) console.log("  FAIL:", f.name, "=>", f.error);
  process.exit(res.failed.length ? 1 : 0);
}
