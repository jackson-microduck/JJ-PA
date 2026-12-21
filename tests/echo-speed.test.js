import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import { withServer } from "./helpers.js";
import { parseComputerCommand, buildHelperScript } from "../src/helper.js";

const sandbox = { console };
vm.runInNewContext(fs.readFileSync(new URL("../public/jjvoice.js", import.meta.url), "utf8"), sandbox);
const JV = sandbox.JJVoice;
const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("acoustic polish has no parallel delayed copy (no doubled voice)", () => {
  const polish = app.slice(app.indexOf("function connectWithPolish"), app.indexOf("const routedAudio"));
  assert.doesNotMatch(polish, /createDelay|Convolver/);
  assert.match(polish, /(?:pres|comp)\.connect\(ctx\.destination\)/);
});

test("recognition is aborted while JJ speaks, even during calls, with a cooldown", () => {
  const setSpeaking = app.slice(app.indexOf("function setSpeaking(on)"), app.indexOf("function setSpeaking(on)") + 600);
  assert.match(setSpeaking, /if \(on\) muteRecognition\(\)/);
  assert.doesNotMatch(setSpeaking, /unmuteRecognitionNow/);
  assert.match(app, /const ECHO_COOLDOWN_MS = 650/);
  assert.match(app, /recognition\.abort\(\)/);
  const onresult = app.slice(app.indexOf("rec.onresult = (ev) => {"), app.indexOf("rec.onresult = (ev) => {") + 700);
  assert.match(onresult, /state\.speaking \|\| state\.ttsPumping \|\| state\.ttsQueue\.length\)\) return/);
  assert.match(app, /isRecentEcho\(clean\)/);
});

test("no double playback: TTS error after start does not replay via speechSynthesis, and fallback timeout cancels", () => {
  assert.match(app, /audio\.onerror = \(\) => done\(started \? true : false\)/);
  const bs = app.slice(app.indexOf("function browserSpeak"), app.indexOf("function stopSpeaking"));
  assert.match(bs, /speechSynthesis\.cancel\(\)/);
  assert.match(app, /lastJob\.key === key/);
});

test("echo overlap detection catches JJ's own words but not new user speech", () => {
  assert.equal(JV.isEchoOfSpoken("all systems are online", "Good day. All systems are online and ready."), true);
  assert.equal(JV.isEchoOfSpoken("systems online ready", "All systems are online and ready"), true);
  assert.equal(JV.isEchoOfSpoken("what is the weather tomorrow", "All systems are online and ready"), false);
});

test("direct computer commands take the fast path and long-poll resolves immediately", async () => {
  assert.deepEqual(parseComputerCommand("open YouTube"), { action: "open_url", args: { url: "https://www.youtube.com/" } });
  assert.deepEqual(parseComputerCommand("open Spotify"), { action: "open_app", args: { app: "Spotify" } });

  const mac = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok").body;
  fs.writeFileSync("/tmp/jm19-test.command", mac);
  execFileSync("bash", ["-n", "/tmp/jm19-test.command"]);
  const parser = mac.slice(mac.indexOf("json_unescape() {"), mac.indexOf("# ---------- JJ-PA extended"));
  assert.doesNotMatch(parser, /python3/, "poll parsing no longer starts Python");
  assert.match(mac, /Fast pure-bash JSON field readers/);
  const loop = mac.slice(mac.indexOf("FAILS=0\nwhile true"));
  assert.doesNotMatch(loop.split("if [ \"$CODE\" != \"200\" ]")[0], /sleep/, "no sleep between successful polls");

  const srv = await withServer();
  try {
    const s = await (await fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    await fetch(`${srv.base}/api/helper/register`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s.token, os: "mac", hostname: "Mac" }),
    });
    const bridge = srv.runtime.helper;
    const sess = bridge.get(s.token);
    const t0 = Date.now();
    const pollP = fetch(`${srv.base}/api/helper/poll?token=${s.token}`).then((r) => r.json());
    await new Promise((r) => setTimeout(r, 50));
    const dispatchP = bridge.dispatch(sess, { action: "open_app", args: { app: "Spotify" } }, 5000);
    const cmd = await pollP;
    const latency = Date.now() - t0 - 50;
    assert.equal(cmd.action, "open_app");
    assert.ok(latency < 500, `long-poll resolved in ${latency}ms`);
    await fetch(`${srv.base}/api/helper/result`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s.token, id: cmd.id, ok: true }),
    });
    assert.equal((await dispatchP).ok, true);
  } finally {
    await srv.close();
  }
});

test("chat computer command replies without an LLM call", async () => {
  let called = 0;
  const ai = {
    status: async () => ({ online: true, model: "x" }),
    async *chatStream() { called++; yield "llm"; },
  };
  const srv = await withServer({ ai });
  try {
    const r = await fetch(`${srv.base}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "open Messages", device: "desktop" }),
    });
    const done = JSON.parse((await r.text()).trim().split("\n").pop());
    assert.equal(called, 0);
    assert.match(done.reply, /Download Helper/);
  } finally {
    await srv.close();
  }
});
