import test from "node:test";
import assert from "node:assert/strict";
import { parseComputerCommands, validateCommand, detectGuardedRequest } from "../src/helper.js";
import { runTrainingRound } from "../training/run-training.mjs";
import { runVoicePhrasingSuite, runAdversarialSecuritySuite, runWave2StatefulSuite } from "../training/wave2-mastery.mjs";
import { runJarvisVoiceAudit, runSpeedBenchmarks, runWave3ConversationalSuite } from "../training/wave3-conversational.mjs";
import { runVoiceRecognitionSuite } from "../training/wave3-voice-recognition.mjs";

test("Messages parser: draft vs explicit draft+send vs vague unasked send", () => {
  // Draft only — never sends
  const draft = parseComputerCommands("draft a message to Mom saying I'm home");
  assert.equal(draft.length, 1);
  assert.equal(draft[0].action, "messages");
  assert.equal(draft[0].args.op, "draft");
  assert.equal(draft[0].args.to, "Mom");
  assert.equal(draft[0].args.body, "I'm home");

  // Explicit draft + click send — produces draft then send with explicit_send: true
  const ds = parseComputerCommands("draft a message to Alex saying I'm ready and click send");
  assert.equal(ds.length, 2);
  assert.equal(ds[0].action, "messages");
  assert.equal(ds[0].args.op, "draft");
  assert.equal(ds[1].action, "messages");
  assert.equal(ds[1].args.op, "send");
  assert.equal(ds[1].args.explicit_send, true);

  // Follow-up explicit click send
  const click = parseComputerCommands("click send");
  assert.equal(click.length, 1);
  assert.equal(click[0].action, "messages");
  assert.equal(click[0].args.op, "send");
  assert.equal(click[0].args.explicit_send, true);

  // Vague unasked send is STILL blocked by safety guard
  assert.equal(detectGuardedRequest("send a message to mom"), "send");

  // Validator rejects messages:send without explicit_send: true
  assert.equal(validateCommand({ action: "messages", args: { op: "send", to: "Mom", body: "hi" } }), null);
  assert.ok(validateCommand({ action: "messages", args: { op: "send", explicit_send: true } }));
});

test("Multi-step command chaining: invisible screen + AirPlay + Wi-Fi recovery", () => {
  const c1 = parseComputerCommands("open YouTube on the invisible screen and AirPlay it to the Living Room TV");
  assert.ok(c1.length >= 3, "expected virtual_display + open + move + airplay chain");
  assert.equal(c1[0].action, "virtual_display");
  assert.equal(c1.at(-1).action, "airplay");
  assert.equal(c1.at(-1).args.device, "Living Room TV");

  const c2 = parseComputerCommands("turn on Wi-Fi and open YouTube");
  assert.equal(c2.length, 2);
  assert.equal(c2[0].action, "wifi");
  assert.equal(c2[0].args.op, "on");
  assert.equal(c2[1].action, "open_url");

  const c3 = parseComputerCommands("put Safari on the fake screen, then slide it over");
  assert.ok(c3.some((c) => c.action === "slide_window_to_main" && c.args.app === "Safari"));
});

test("Expanded Wi-Fi and AirPlay audio parsing + injection rejection", () => {
  const scan = parseComputerCommands("scan nearby Wi-Fi networks");
  assert.equal(scan[0].action, "wifi");
  assert.equal(scan[0].args.op, "list_networks");

  const conn = parseComputerCommands("connect to Wi-Fi School-WiFi");
  assert.equal(conn[0].action, "wifi");
  assert.equal(conn[0].args.op, "connect");
  assert.equal(conn[0].args.ssid, "School-WiFi");

  const ip = parseComputerCommands("what's my Wi-Fi IP address");
  assert.equal(ip[0].action, "wifi");
  assert.equal(ip[0].args.op, "ip_info");

  const audio = parseComputerCommands("switch AirPlay audio to Living Room TV");
  assert.equal(audio[0].action, "airplay");
  assert.equal(audio[0].args.op, "audio");
  assert.equal(audio[0].args.device, "Living Room TV");

  // Shell injection rejected
  assert.equal(validateCommand({ action: "wifi", args: { op: "connect", ssid: "Home; rm -rf /" } }), null);
  assert.equal(validateCommand({ action: "messages", args: { op: "draft", to: "Mom$(id)", body: "hi" } }), null);
});

test("Mac Training Room: full 72-scenario end-to-end simulation passes 100%", async () => {
  const res = await runTrainingRound();
  assert.equal(res.failed.length, 0, "Failed scenarios: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 72);
});

test("Wave 2: 105 messy spoken voice-to-text phrasings pass 100%", () => {
  const res = runVoicePhrasingSuite();
  assert.equal(res.failed.length, 0, "Failed phrasings: " + res.failed.map((f) => f.phrase).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 105);
});

test("Wave 2: 40 adversarial security & injection tests are 100% blocked", () => {
  const res = runAdversarialSecuritySuite();
  assert.equal(res.failed.length, 0, "Failed security tests: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 40);
});

test("Wave 2: full 28+ capability stateful mastery, all 15 Settings panes, chaos recovery & latency", async () => {
  const res = await runWave2StatefulSuite();
  assert.equal(res.failed.length, 0, "Failed stateful tests: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.latency.avgMs < 500, "unexpectedly slow avg latency: " + res.latency.avgMs);
});

test("Wave 3: v2.1 J.A.R.V.I.S. Studio voice lock-in (zero echo, British-only fallback, 5-stage polish)", () => {
  const res = runJarvisVoiceAudit();
  assert.equal(res.failed.length, 0, "Failed voice audit: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
});

test("Wave 3: TTS LRU cache (<10ms) & hedged two-host AI racing benchmarks", async () => {
  const res = await runSpeedBenchmarks();
  assert.equal(res.failed.length, 0, "Failed speed benchmarks: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
});

test("Wave 3: 85-transcript voice recognition mastery, preservation guards & alternative scoring", () => {
  const res = runVoiceRecognitionSuite();
  assert.equal(res.failed.length, 0, "Failed voice recognition: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 85);
});

test("Wave 3: multi-turn stateful conversational Mac flows & <50ms local fast-path", async () => {
  const res = await runWave3ConversationalSuite();
  assert.equal(res.failed.length, 0, "Failed multi-turn flows: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
});
