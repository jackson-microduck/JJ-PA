/** AirPlay + Bluetooth end-to-end training: real server + real JJ-PA-Helper.command against the simulated Mac. */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { withServer } from "../tests/helpers.js";
import { createMacTrainingRoom } from "./mac-training-room.js";
import { parseComputerCommands, validateCommand } from "../src/helper.js";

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

export async function runAirPlayBluetoothTraining(options = {}) {
  const aiStub = { status: async () => ({ online: true, model: "sim-llm" }), async *chatStream() { yield "LLM_FALLBACK"; } };
  const srv = await withServer({ ai: aiStub });
  const room = createMacTrainingRoom({ hasSwitchAudioSource: !!options.switchAudioSource, ...(options.stateOverrides || {}) });
  const jar = cookieJar();
  let helperProc = null;
  const results = [];
  const ok = (c, m) => { if (!c) throw new Error(m || "assertion failed"); };

  async function say(message, source = "voice") {
    const r = await jar.fetch(srv.base + "/api/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, source, device: "desktop" }),
    });
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
    return lines.find((l) => l.type === "done") || lines.at(-1);
  }
  async function scenario(name, fn) {
    try { await fn(); results.push({ name, ok: true }); }
    catch (err) { results.push({ name, ok: false, error: String(err.message || err) }); }
  }
  const st = () => room.readState();
  const bt = (n) => st().bluetooth.devices.find((d) => d.name === n);
  const BUILTIN = "MacBook Neo Speakers";
  const spoken = () => st().spoken || [];

  try {
    const sess = await (await jar.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
    const dl = await jar.fetch(srv.base + "/api/helper/download?os=mac&token=" + sess.token);
    const scriptPath = path.join(room.dir, "JJ-PA-Helper.command");
    fs.writeFileSync(scriptPath, await dl.text(), { mode: 0o755 });
    helperProc = spawn("bash", [scriptPath], { env: room.env(), stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    helperProc.stdout.on("data", (d) => { log += d; });
    helperProc.stderr.on("data", (d) => { log += d; });
    let connected = false;
    for (let i = 0; i < 60 && !connected; i++) {
      const s = await (await jar.fetch(srv.base + "/api/helper/status")).json();
      connected = s.connected && log.includes("Connected");
      if (!connected) await new Promise((r) => setTimeout(r, 100));
    }
    if (!connected) throw new Error("Helper did not connect: " + log);

    // ---- Parser + validator checks ----
    await scenario("parser: discovery phrases", async () => {
      for (const p of ["list airplay devices", "find airplay speakers", "what airplay devices are on wifi", "discover airplay"]) {
        const c = parseComputerCommands(p);
        ok(c.length === 1 && c[0].action === "airplay" && c[0].args.op === "list_devices", p + " -> " + JSON.stringify(c));
        ok(validateCommand(c[0]), "validator rejected " + p);
      }
    });
    await scenario("parser: announce phrases + validation", async () => {
      const cases = [
        ["say JJ here on the Living Room HomePod and come back", "airplay", "Living Room HomePod", "JJ here"],
        ["play JJ here on Living Room TV speaker then return to my laptop", "airplay", "Living Room TV", "JJ here"],
        ["announce JJ here on Kitchen Speaker", "airplay", "Kitchen Speaker", "JJ here"],
        ["jump to Office HomePod, say JJ here, and come back", "airplay", "Office HomePod", "JJ here"],
        ["say hello Todd on Bambu Speaker over bluetooth and come back", "bluetooth", "Bambu Speaker", "hello Todd"],
      ];
      for (const [p, action, device, text] of cases) {
        const c = parseComputerCommands(p);
        ok(c.length === 1 && c[0].action === action && c[0].args.op === "announce" && c[0].args.device === device && c[0].args.text === text, p + " -> " + JSON.stringify(c));
      }
      const v = validateCommand({ action: "airplay", args: { op: "announce", device: "Kitchen Speaker" } });
      ok(v && v.args.text === "JJ here", "default phrase: " + JSON.stringify(v));
      const bad = validateCommand({ action: "airplay", args: { op: "announce", device: "Kitchen; rm -rf ~" } });
      ok(!bad, "injection device accepted");
      const cleaned = validateCommand({ action: "airplay", args: { op: "announce", device: "Kitchen Speaker", text: "hi $(id)" } });
      ok(!cleaned, "phrase with shell metacharacters accepted: " + JSON.stringify(cleaned));
      ok(!validateCommand({ action: "airplay", args: { op: "announce", device: "Kitchen Speaker", text: "x".repeat(201) } }), "long phrase accepted");
      ok(!validateCommand({ action: "bluetooth", args: { op: "announce" } }), "bluetooth announce without device accepted");
    });

    // ---- AirPlay discovery ----
    for (const [p, src] of [["list airplay devices", "voice"], ["find airplay speakers", "typed"], ["what airplay devices are on wifi", "voice"], ["discover airplay", "typed"]]) {
      await scenario("airplay discovery: " + p, async () => {
        const d = await say(p, src);
        ok(d.computer_control?.ok, "got: " + d.reply);
        for (const n of ["Living Room TV", "Bedroom Apple TV", "Living Room HomePod", "Kitchen Speaker", "Office HomePod"]) ok(d.reply.includes(n), "missing " + n + " in: " + d.reply);
        ok(!/A1B2C3D4E5F6/.test(d.reply), "RAOP hex prefix leaked: " + d.reply);
        ok((d.reply.match(/Living Room HomePod/g) || []).length === 1, "duplicate: " + d.reply);
      });
    }

    await scenario("airplay discovery: fallback to display list when dns-sd finds nothing", async () => {
      room.updateState((s) => { s.hasDnsSd = false; s.displays.push({ id: 9, name: "Living Room TV", main: false, virtual: false, x: 5000, y: 0, width: 1920, height: 1080 }); });
      const d = await say("find airplay devices", "typed");
      room.updateState((s) => { s.hasDnsSd = true; s.displays = s.displays.filter((x) => x.id !== 9); });
      ok(d.computer_control?.ok && d.reply.includes("Living Room TV"), "got: " + d.reply);
    });
    await scenario("airplay: disconnect when nothing is mirroring still returns audio to MacBook", async () => {
      room.updateState((s) => { s.airplay.audioDevice = "Office HomePod"; });
      const d = await say("disconnect airplay");
      ok(d.computer_control?.ok && st().airplay.audioDevice === BUILTIN, "audio=" + st().airplay.audioDevice + " " + d.reply);
    });

    // ---- AirPlay connect ----
    await scenario("airplay: connect video to Living Room TV", async () => {
      const d = await say("AirPlay to Living Room TV");
      ok(d.computer_control?.ok && st().airplay.connectedTo === "Living Room TV", "got: " + d.reply + " " + JSON.stringify(st().airplay));
    });
    await scenario("airplay: switch audio to Kitchen Speaker", async () => {
      const d = await say("switch AirPlay audio to Kitchen Speaker");
      ok(d.computer_control?.ok && st().airplay.audioDevice === "Kitchen Speaker", "audio=" + st().airplay.audioDevice + " " + d.reply);
    });
    await scenario("airplay: clean disconnect stops mirroring and returns audio to MacBook", async () => {
      const d = await say("disconnect AirPlay", "typed");
      const s = st();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(s.airplay.connectedTo === null, "still mirroring");
      ok(s.airplay.audioDevice === BUILTIN, "audio=" + s.airplay.audioDevice);
      ok(!s.openedPanes.includes("com.apple.Displays-Settings.extension"), "opened Displays settings instead of disconnecting");
      ok(/MacBook speakers/.test(d.reply), "reply: " + d.reply);
    });
    await scenario("airplay: connect Bedroom Apple TV then stop screen mirroring", async () => {
      await say("AirPlay to Bedroom Apple TV");
      ok(st().airplay.connectedTo === "Bedroom Apple TV", "not connected");
      const d = await say("stop screen mirroring");
      ok(d.computer_control?.ok && st().airplay.connectedTo === null, "got: " + d.reply);
    });

    // ---- Speak and return (AirPlay) ----
    const ann = [
      ["say JJ here on the Living Room HomePod and come back", "Living Room HomePod", "JJ here", "voice"],
      ["play JJ here on Living Room TV speaker then return to my laptop", "Living Room TV", "JJ here", "voice"],
      ["announce hello from JJ on Kitchen Speaker", "Kitchen Speaker", "hello from JJ", "typed"],
      ["jump to Office HomePod, say JJ here, and come back", "Office HomePod", "JJ here", "voice"],
    ];
    for (const [p, dev, phrase, src] of ann) {
      await scenario("airplay announce: " + p, async () => {
        const before = spoken().length;
        const d = await say(p, src);
        const sp = spoken();
        ok(d.computer_control?.ok, "got: " + d.reply);
        ok(sp.length === before + 1, "say not called: " + JSON.stringify(sp));
        ok(sp.at(-1).text === phrase && sp.at(-1).device === dev, "spoke " + JSON.stringify(sp.at(-1)));
        ok(sp.at(-1).voice === "Daniel", "voice=" + sp.at(-1).voice);
        ok(st().airplay.audioDevice === BUILTIN, "did not return: " + st().airplay.audioDevice);
        ok(d.reply.includes(`Switched audio to ${dev}, spoke "${phrase}", and returned audio to MacBook Speakers.`), "reply: " + d.reply);
      });
    }

    // ---- Bluetooth ----
    await scenario("bluetooth: status", async () => {
      const d = await say("bluetooth status");
      ok(d.computer_control?.ok && /AirPods Pro/.test(d.reply), "got: " + d.reply);
    });
    await scenario("bluetooth: list devices (typed)", async () => {
      const d = await say("list bluetooth devices", "typed");
      ok(d.computer_control?.ok && /Bambu Speaker/.test(d.reply), "got: " + d.reply);
    });
    await scenario("bluetooth: turn off then on", async () => {
      await say("turn bluetooth off");
      ok(!st().bluetooth.power, "still on");
      await say("turn bluetooth on");
      ok(st().bluetooth.power, "still off");
    });
    await scenario("bluetooth: connect Bambu Speaker", async () => {
      const d = await say("connect my Bambu Speaker over bluetooth");
      ok(d.computer_control?.ok && bt("Bambu Speaker").connected, "got: " + d.reply);
    });
    await scenario("bluetooth: disconnect Bambu Speaker", async () => {
      const d = await say("disconnect Bambu Speaker");
      ok(d.computer_control?.ok && !bt("Bambu Speaker").connected, "got: " + d.reply);
    });
    await scenario("bluetooth announce: say JJ here on Bambu Speaker over bluetooth and come back", async () => {
      const before = spoken().length;
      const d = await say("say JJ here on Bambu Speaker over bluetooth and come back");
      const sp = spoken();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(sp.length === before + 1 && sp.at(-1).device === "Bambu Speaker" && sp.at(-1).text === "JJ here", "spoke " + JSON.stringify(sp.at(-1)) + " " + d.reply);
      ok(!bt("Bambu Speaker").connected, "bluetooth speaker left connected");
      ok(st().airplay.audioDevice === BUILTIN, "audio=" + st().airplay.audioDevice);
    });
    await scenario("bluetooth announce: custom phrase (typed)", async () => {
      const d = await say("announce Todd is home on Bambu Speaker via bluetooth", "typed");
      const sp = spoken();
      ok(d.computer_control?.ok && sp.at(-1).text === "Todd is home" && sp.at(-1).device === "Bambu Speaker", "spoke " + JSON.stringify(sp.at(-1)) + " " + d.reply);
      ok(!bt("Bambu Speaker").connected && st().airplay.audioDevice === BUILTIN, "not returned");
    });
    await scenario("bluetooth: disconnect AirPods Pro (typed)", async () => {
      const d = await say("disconnect AirPods Pro", "typed");
      ok(d.computer_control?.ok && !bt("AirPods Pro").connected, "got: " + d.reply);
    });
    await scenario("airplay announce to unknown device fails cleanly", async () => {
      const before = spoken().length;
      const d = await say("say JJ here on Garage Speaker and come back");
      ok(spoken().length === before, "spoke on unknown device");
      ok(st().airplay.audioDevice === BUILTIN, "audio left routed");
      ok(/couldn't switch audio|Garage Speaker/.test(d.reply), "reply: " + d.reply);
    });
  } finally {
    try { helperProc?.kill("SIGTERM"); } catch {}
    room.cleanup();
    await srv.close?.();
  }
  return results;
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  const res = await runAirPlayBluetoothTraining({ switchAudioSource: process.argv.includes("--sas") });
  for (const r of res) console.log((r.ok ? "PASS" : "FAIL") + "  " + r.name + (r.ok ? "" : "  -- " + r.error));
  const passed = res.filter((r) => r.ok).length;
  console.log(`${passed}/${res.length} passed`);
  process.exit(passed === res.length ? 0 : 1);
}
