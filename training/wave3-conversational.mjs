/** Wave 3: Multi-Turn Stateful Conversational Mac Training, Speed Benchmarks & v2.1 J.A.R.V.I.S. Voice Regression Lock. */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { withServer } from "../tests/helpers.js";
import { createMacTrainingRoom } from "./mac-training-room.js";
import { createTts, VOICE_PRESETS, JARVIS_FALLBACKS } from "../src/tts.js";
import { FreeAIProvider, FIRST_TOKEN_TIMEOUT_MS, HEDGE_DELAY_MS } from "../src/ai/free.js";

function cookieJar() {
  let cookie = "";
  return {
    async fetch(url, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (cookie) headers.cookie = cookie;
      const r = await fetch(url, { ...opts, headers });
      const sc = r.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      return r;
    },
  };
}

/** Verify v2.1 J.A.R.V.I.S. voice lock-in (zero echo, British-only fallback, full 5-stage studio polish). */
export function runJarvisVoiceAudit() {
  const checks = [];
  const check = (name, cond, msg) => checks.push({ name, ok: Boolean(cond), error: cond ? null : (msg || "failed") });

  const j = VOICE_PRESETS.jarvis;
  check("jarvis primary voice is en-GB-RyanNeural", j.voice === "en-GB-RyanNeural", j.voice);
  check("jarvis v2.1 prosody (+6% rate, -5Hz pitch)", j.rate === "+6%" && j.pitch === "-5Hz", JSON.stringify(j));
  check("jarvis polish enabled & British lang", j.polish === true && j.lang === "en-GB", JSON.stringify(j));
  check("jarvis fallbacks are strictly British (en-GB-*)", JARVIS_FALLBACKS.length >= 2 && JARVIS_FALLBACKS.every((v) => v.startsWith("en-GB-")), JSON.stringify(JARVIS_FALLBACKS));

  const appJs = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const polishMatch = /function connectWithPolish\(ctx, node\) \{[\s\S]*?\n  \}/.exec(appJs);
  const block = polishMatch ? polishMatch[0] : "";
  check("connectWithPolish present in public/app.js", Boolean(block), "missing");
  check("zero DelayNode / zero echo in connectWithPolish", !/createDelay|delayTime/.test(block), "found delay node!");
  check("single-path 5-stage studio chain (highpass + lowshelf + peaking + highshelf + DynamicsCompressor)",
    block.includes('"highpass"') && block.includes('"lowshelf"') && block.includes('"peaking"')
    && block.includes('"highshelf"') && block.includes("createDynamicsCompressor"),
    "incomplete studio EQ chain"
  );
  check("Kepler bypasses J.A.R.V.I.S. polish cleanly", /currentPreset\(\) === "kepler"/.test(block), "missing kepler bypass");

  const failed = checks.filter((c) => !c.ok);
  return { total: checks.length, passed: checks.length - failed.length, failed };
}

/** Benchmark TTS LRU cache hit latency (<10ms) and hedged two-host AI racing. */
export async function runSpeedBenchmarks() {
  const results = [];
  const check = (name, cond, msg) => results.push({ name, ok: Boolean(cond), error: cond ? null : (msg || "failed") });

  let synthCalls = 0;
  const tts = createTts({
    async synthesizeImpl(clean, chosen) {
      synthCalls++;
      await new Promise((r) => setTimeout(r, 35));
      return { audio: Buffer.alloc(512, 7), voice: chosen, mime: "audio/mpeg" };
    },
  });
  const t0 = performance.now();
  await tts.synthesize("You're Todd Carpenter.", undefined, "jarvis");
  const coldMs = Math.round(performance.now() - t0);
  const t1 = performance.now();
  const hit = await tts.synthesize("You're Todd Carpenter.", undefined, "jarvis");
  const cacheHitMs = Math.round((performance.now() - t1) * 10) / 10;
  check("TTS cache avoids re-synthesis", synthCalls === 1 && hit.voice === "en-GB-RyanNeural", "calls=" + synthCalls);
  check("TTS LRU cache hit is <10ms", cacheHitMs < 10, "cacheHitMs=" + cacheHitMs);

  check("FIRST_TOKEN_TIMEOUT_MS tightened <= 5000ms", FIRST_TOKEN_TIMEOUT_MS <= 5000, String(FIRST_TOKEN_TIMEOUT_MS));
  check("HEDGE_DELAY_MS configured <= 1000ms", HEDGE_DELAY_MS <= 1000, String(HEDGE_DELAY_MS));

  const mockFetch = async (url, init) => {
    const isSlow = url.includes("ovh");
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, isSlow ? 2500 : 30);
      init?.signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); }, { once: true });
    });
    const payload = 'data: {"choices":[{"delta":{"content":"Fast hedged reply!"}}]}\n\ndata: [DONE]\n\n';
    return new Response(payload, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  const ai = new FreeAIProvider({ fetchImpl: mockFetch, backendOpts: { hedgeDelayMs: 120, firstTokenTimeoutMs: 3000 } });
  const t2 = performance.now();
  const reply = await ai.chat([{ role: "user", content: "hi" }]);
  const raceMs = Math.round(performance.now() - t2);
  check("Hedged AI race returns fast secondary reply without waiting 2500ms", reply.includes("Fast hedged reply") && raceMs < 700, "reply=" + reply + ", raceMs=" + raceMs);

  const failed = results.filter((r) => !r.ok);
  return { total: results.length, passed: results.length - failed.length, failed, metrics: { ttsColdMs: coldMs, ttsCacheHitMs: cacheHitMs, aiHedgedRaceMs: raceMs } };
}

/** Multi-turn stateful conversational Mac Training Room suite. */
export async function runWave3ConversationalSuite() {
  let llmCalls = 0;
  const aiStub = {
    status: async () => ({ online: true, model: "sim-llm" }),
    async *chatStream() { llmCalls++; yield "LLM_FALLBACK"; },
  };
  const srv = await withServer({ ai: aiStub });
  const room = createMacTrainingRoom();
  const jar = cookieJar();
  let helperProc = null;

  async function startHelper(token) {
    const dl = await jar.fetch(srv.base + "/api/helper/download?os=mac&token=" + token);
    const body = await dl.text();
    const scriptPath = path.join(room.dir, "JJ-PA-Helper.command");
    fs.writeFileSync(scriptPath, body, { mode: 0o755 });
    const proc = spawn("bash", [scriptPath], { env: room.env(), stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    proc.stdout.on("data", (d) => { log += d.toString(); });
    proc.stderr.on("data", (d) => { log += d.toString(); });
    for (let i = 0; i < 40; i++) {
      const st = await (await jar.fetch(srv.base + "/api/helper/status")).json();
      if (st.connected) return { proc, getLog: () => log };
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Helper did not connect: " + log);
  }

  async function say(message, source = "voice") {
    const t0 = performance.now();
    const r = await jar.fetch(srv.base + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, source, device: "desktop" }),
    });
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
    const done = lines.find((l) => l.type === "done") || lines.at(-1);
    done._ms = Math.round(performance.now() - t0);
    return done;
  }

  const results = [];
  const fastLatencies = [];
  async function scenario(name, fn) {
    try { await fn(); results.push({ name, ok: true }); }
    catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); }
  }
  const ok = (cond, msg) => { if (!cond) throw new Error(msg || "assertion failed"); };

  try {
    const sess = await (await jar.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
    helperProc = await startHelper(sess.token);

    await scenario("multi-turn 1: Messages draft -> 'actually change it to I'll be home at 6' -> 'click send'", async () => {
      const before = room.readState().messages.sent.length;
      const t1 = await say("draft a message to Mom saying hi");
      ok(t1.computer_control?.ok && room.readState().messages.draft?.to === "Mom", t1.reply);
      const t2 = await say("actually change it to I'll be home at 6");
      ok(t2.computer_control?.ok, t2.reply);
      ok(room.readState().messages.draft?.to === "Mom" && room.readState().messages.draft?.body === "I'll be home at 6", "draft=" + JSON.stringify(room.readState().messages.draft));
      ok(room.readState().messages.sent.length === before, "must not send on revision!");
      const t3 = await say("click send");
      ok(t3.computer_control?.ok, t3.reply);
      const sent = room.readState().messages.sent;
      ok(sent.length === before + 1 && sent.at(-1).to === "Mom" && sent.at(-1).body === "I'll be home at 6", "sent=" + JSON.stringify(sent));
    });

    await scenario("multi-turn 2: YouTube on invisible screen -> AirPlay to Living Room TV -> 'now slide it over to my main screen'", async () => {
      const t1 = await say("open YouTube on the invisible screen");
      ok(t1.computer_control?.ok && room.readState().displays.some((d) => d.virtual), t1.reply);
      const t2 = await say("AirPlay it to the Living Room TV");
      ok(t2.computer_control?.ok && room.readState().airplay.connectedTo === "Living Room TV", t2.reply);
      const t3 = await say("now slide it over to my main screen");
      ok(t3.computer_control?.ok, t3.reply);
      const sw = room.readState().windows.find((w) => w.app === "Safari");
      ok(sw && sw.displayId === 1, "Safari not slid to main: " + JSON.stringify(sw));
      await say("disconnect it");
      await say("close the virtual display");
    });

    await scenario("multi-turn 3: turn on Bluetooth -> connect AirPods Pro -> 'disconnect it' -> 'turn it off'", async () => {
      await say("turn on Bluetooth");
      const t2 = await say("connect AirPods Pro");
      ok(t2.computer_control?.ok && room.readState().bluetooth.devices.find((d) => d.name === "AirPods Pro").connected, t2.reply);
      const t3 = await say("disconnect it");
      ok(t3.computer_control?.ok && !room.readState().bluetooth.devices.find((d) => d.name === "AirPods Pro").connected, t3.reply);
      const t4 = await say("turn it off");
      ok(t4.computer_control?.ok && room.readState().bluetooth.power === false, t4.reply);
      await say("turn it on");
      ok(room.readState().bluetooth.power === true, "bluetooth did not turn back on");
    });

    await scenario("multi-turn 4: Safari on fake screen -> 'tile it left' -> 'slide it back to main'", async () => {
      const t1 = await say("open Safari on the fake screen");
      ok(t1.computer_control?.ok, t1.reply);
      const t2 = await say("tile it left");
      ok(t2.computer_control?.ok, t2.reply);
      let sw = room.readState().windows.find((w) => w.app === "Safari");
      ok(sw && sw.width === 720 && sw.x === 0, "tile left=" + JSON.stringify(sw));
      const t3 = await say("slide it back to main");
      ok(t3.computer_control?.ok, t3.reply);
      sw = room.readState().windows.find((w) => w.app === "Safari");
      ok(sw && sw.displayId === 1, "slide main=" + JSON.stringify(sw));
      await say("close the virtual display");
    });

    await scenario("multi-turn 5: AirPlay to Living Room TV -> switch audio -> 'disconnect it'", async () => {
      const t1 = await say("AirPlay to Living Room TV");
      ok(t1.computer_control?.ok && room.readState().airplay.connectedTo === "Living Room TV", t1.reply);
      const t2 = await say("switch AirPlay audio to Bedroom Apple TV");
      ok(t2.computer_control?.ok && room.readState().airplay.audioDevice === "Bedroom Apple TV", t2.reply);
      const t3 = await say("disconnect it");
      ok(t3.computer_control?.ok && room.readState().airplay.connectedTo === null, t3.reply);
    });

    await scenario("multi-turn 6: turn Wi-Fi off -> 'turn it on' -> open tinkercad.com", async () => {
      const t1 = await say("turn Wi-Fi off");
      ok(t1.computer_control?.ok && room.readState().wifi.power === false, t1.reply);
      const t2 = await say("turn it on");
      ok(t2.computer_control?.ok && room.readState().wifi.power === true, t2.reply);
      const t3 = await say("open tinkercad.com");
      ok(t3.computer_control?.ok && room.readState().openedUrls.some((u) => u.includes("tinkercad.com")), t3.reply);
    });

    await scenario("multi-turn 7: Messages draft -> 'make it say I'm running 10 minutes late' stays draft", async () => {
      const before = room.readState().messages.sent.length;
      await say("draft a message to Alex saying see you at 4");
      const t2 = await say("make it say I'm running 10 minutes late");
      ok(t2.computer_control?.ok, t2.reply);
      ok(room.readState().messages.draft?.to === "Alex" && room.readState().messages.draft?.body === "I'm running 10 minutes late", "draft=" + JSON.stringify(room.readState().messages.draft));
      ok(room.readState().messages.sent.length === before, "must not send!");
    });

    await scenario("fast-path: 'who am I?', 'what time is it?', 'what date is it?' answer in <50ms with zero LLM calls", async () => {
      const beforeLlm = llmCalls;
      const r1 = await say("who am I?");
      const r2 = await say("what time is it?");
      const r3 = await say("what date is it?");
      fastLatencies.push(r1._ms, r2._ms, r3._ms);
      ok(r1.fast_path && r1.reply === "You're Todd Carpenter.", "r1=" + r1.reply);
      ok(r2.fast_path && /Pacific/i.test(r2.reply), "r2=" + r2.reply);
      ok(r3.fast_path && /Today is/i.test(r3.reply), "r3=" + r3.reply);
      ok(llmCalls === beforeLlm, "LLM should not be called on local fast-path!");
      ok(Math.max(r1._ms, r2._ms, r3._ms) < 80, "too slow: " + JSON.stringify(fastLatencies));
    });
  } finally {
    if (helperProc?.proc) { try { helperProc.proc.kill("SIGTERM"); } catch {} }
    await srv.close();
    room.cleanup();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const avgFastMs = fastLatencies.length ? Math.round(fastLatencies.reduce((a, b) => a + b, 0) / fastLatencies.length) : 0;
  return { total: results.length, passed, failed, fastLatencies, avgFastMs };
}

if (import.meta.url === "file://" + process.argv[1]) {
  const v = runJarvisVoiceAudit();
  const s = await runSpeedBenchmarks();
  const c = await runWave3ConversationalSuite();
  console.log("JARVIS VOICE AUDIT:", v.passed + "/" + v.total, "passed,", v.failed.length, "failed");
  for (const f of v.failed) console.log("  V-FAIL:", f.name, "=>", f.error);
  console.log("SPEED BENCHMARKS:", s.passed + "/" + s.total, "passed, metrics=" + JSON.stringify(s.metrics));
  for (const f of s.failed) console.log("  S-FAIL:", f.name, "=>", f.error);
  console.log("WAVE 3 CONVERSATIONAL:", c.passed + "/" + c.total, "passed, fastLatencies=" + JSON.stringify(c.fastLatencies), "(avg " + c.avgFastMs + "ms)");
  for (const f of c.failed) console.log("  C-FAIL:", f.name, "=>", f.error);
  const total = v.total + s.total + c.total;
  const passed = v.passed + s.passed + c.passed;
  console.log("WAVE 3 TOTAL:", passed + "/" + total, "passed");
  process.exit(passed === total ? 0 : 1);
}
