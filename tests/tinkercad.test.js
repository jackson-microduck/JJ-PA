import test from "node:test";
import assert from "node:assert/strict";
import { runTinkercadTraining } from "../training/tinkercad-training.mjs";
import { runTinkercadWave2 } from "../training/tinkercad-wave2.mjs";

test("Tinkercad Replica & Measurement Engine: all 68 progressive challenges pass with <= 0.05mm error", async () => {
  const res = await runTinkercadTraining();
  assert.equal(res.failed.length, 0, "Failed challenges: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 68);
  assert.ok(res.maxErrorMm <= 0.05, "maxErrorMm=" + res.maxErrorMm);
});

test("Tinkercad Mastery Wave 2: spoken measurements, fasteners, compartments, text, references, fit & multi-turn revisions pass with <= 0.05mm error", async () => {
  const res = await runTinkercadWave2();
  assert.equal(res.failed.length, 0, "Failed challenges: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 60);
  assert.ok(res.maxErrorMm <= 0.05, "maxErrorMm=" + res.maxErrorMm);
});
