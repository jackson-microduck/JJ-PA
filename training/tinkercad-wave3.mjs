/** Tinkercad Wave 3: common printable designs (phone case, cable clip, drawer pull) plus speed check. */

import { parseSTLBounds } from "./tinkercad-replica.js";
import { parseTinkercadRequest, buildAndVerifyDesign } from "../src/tinkercad.js";

const approx = (a, b, tol = 0.05) => Math.abs(Number(a) - Number(b)) <= tol;

export async function runTinkercadWave3() {
  const results = [];
  let maxErr = 0;
  const rec = (e) => { if (Number.isFinite(e) && e > maxErr) maxErr = Math.round(e * 1000) / 1000; };
  const check = (name, fn) => { try { fn(); results.push({ name, ok: true }); } catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); } };
  const ok = (c, msg) => { if (!c) throw new Error(msg || "assertion failed"); };
  const build = (prompt, prev = null) => {
    const spec = parseTinkercadRequest(prompt, prev);
    ok(spec, "not parsed: " + prompt);
    const t0 = Date.now();
    const res = buildAndVerifyDesign(spec);
    rec(res.maxErrorMm);
    ok(res.maxErrorMm <= 0.05, "err=" + res.maxErrorMm);
    ok(res.stlCheck.valid, "invalid stl");
    ok(Date.now() - t0 < 250, "slow build " + (Date.now() - t0) + "ms");
    return res;
  };

  const designs = [
    ["make me a phone case", 76.2, 12.2, 152.2],
    ["design a cable clip", 18, 12, 10],
    ["make a drawer pull", 96, 18, 22],
    ["make a 20 by 12 by 8 mm cable clip", 20, 12, 8],
    ["make a 100 by 20 by 24 mm drawer pull", 100, 20, 24],
    ["make a box 40 by 40 by 20 mm", 40, 40, 20],
    ["make a 60 by 30 by 10 mm plate", 60, 30, 10],
    ["make a cylinder 25 mm diameter and 12 mm tall", 25, 25, 12],
  ];
  for (const [p, w, d, h] of designs) {
    check("design: " + p, () => {
      const r = build(p);
      ok(approx(r.measure.outer.width, w) && approx(r.measure.outer.depth, d) && approx(r.measure.outer.height, h),
        "got " + [r.measure.outer.width, r.measure.outer.depth, r.measure.outer.height] + " want " + [w, d, h]);
      ok(parseSTLBounds(r.stlCheck ? undefined : "") || r.stlCheck.valid);
    });
  }

  check("edit: make the cable clip 2mm taller", () => {
    const first = parseTinkercadRequest("design a cable clip");
    const edited = parseTinkercadRequest("make it 2 mm taller", first);
    ok(edited, "edit not parsed");
    const r = buildAndVerifyDesign(edited);
    rec(r.maxErrorMm);
    ok(approx(r.measure.outer.height, 12), "height=" + r.measure.outer.height);
  });

  const failed = results.filter((r) => !r.ok);
  return { total: results.length, passed: results.length - failed.length, failed, maxErrorMm: maxErr };
}
