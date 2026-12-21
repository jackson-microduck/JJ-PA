import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withServer } from "./helpers.js";
import { parseComputerCommand, sanitizeAppName, sanitizeUrl, buildHelperScript } from "../src/helper.js";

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

async function chat(base, message, jar, device = "desktop") {
  const r = await jar.fetch(`${base}/api/chat`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, source: "text", device }),
  });
  const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
  return lines.find((l) => l.type === "done") || lines.at(-1);
}

test("computer command parsing is structured and safe", () => {
  assert.deepEqual(parseComputerCommand("open Messages"), { action: "open_app", args: { app: "Messages" } });
  assert.deepEqual(parseComputerCommand("JJ, open Safari please"), { action: "open_app", args: { app: "Safari" } });
  assert.deepEqual(parseComputerCommand("set volume to 50"), { action: "volume", args: { mode: "set", level: 50 } });
  assert.equal(parseComputerCommand("open a new chat"), null);
  assert.equal(parseComputerCommand("what is the capital of France?"), null);
  assert.equal(sanitizeAppName('Safari"; rm -rf ~'), null);
  assert.equal(sanitizeAppName("Calculator; touch x"), null);
  assert.equal(sanitizeUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeUrl("file:///etc/passwd"), null);
});

test("helper session, script generation, roundtrip, disconnect", async () => {
  const srv = await withServer();
  try {
    const jar = cookieJar();
    const s1 = await (await jar.fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    assert.ok(s1.token && s1.token.length >= 40);
    assert.equal(s1.connected, false);
    const s2 = await (await jar.fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    assert.equal(s2.token, s1.token, "same browser session keeps its token");
    const other = await (await fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    assert.notEqual(other.token, s1.token, "different browser sessions get different tokens");

    const mac = await jar.fetch(`${srv.base}/api/helper/download?os=mac&token=${s1.token}`, { headers: { "x-forwarded-proto": "https" } });
    assert.match(mac.headers.get("content-disposition"), /attachment; filename="JJ-PA-Helper\.command"/);
    const macBody = await mac.text();
    assert.ok(macBody.startsWith("#!/bin/bash"));
    assert.ok(macBody.includes(`TOKEN='${s1.token}'`));
    assert.ok(macBody.includes("/api/helper/poll?token=$TOKEN"));
    assert.ok(macBody.includes("JJ-PA Computer Control Connected!"));
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jjh-")), "h.command");
    fs.writeFileSync(tmp, macBody);
    execFileSync("bash", ["-n", tmp]);

    const win = await jar.fetch(`${srv.base}/api/helper/download?os=win&token=${s1.token}`);
    assert.match(win.headers.get("content-disposition"), /filename="JJ-PA-Helper\.bat"/);
    const winBody = await win.text();
    assert.ok(winBody.startsWith("@echo off"));
    assert.ok(winBody.includes("powershell -NoProfile"));
    const b64 = [...winBody.matchAll(/%JJB64%" echo ([A-Za-z0-9+\/=]+)/g)].map((m) => m[1]).join("");
    const ps = Buffer.from(b64, "base64").toString("utf16le");
    assert.ok(ps.includes(`$Token = '${s1.token}'`));
    assert.ok(ps.includes("/api/helper/register"));

    // register -> status -> dispatch via chat -> poll -> result
    const reg = await (await fetch(`${srv.base}/api/helper/register`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s1.token, os: "mac", hostname: "Todd's Mac" }),
    })).json();
    assert.equal(reg.ok, true);
    assert.equal(reg.connected, true);
    const st = await (await jar.fetch(`${srv.base}/api/helper/status`)).json();
    assert.equal(st.connected, true);
    assert.equal(st.os, "mac");
    assert.equal(st.hostname, "Todd's Mac");

    const pollP = fetch(`${srv.base}/api/helper/poll?token=${s1.token}`).then((r) => r.json());
    await new Promise((r) => setTimeout(r, 100));
    const chatP = chat(srv.base, "open Messages", jar);
    const cmd = await pollP;
    assert.equal(cmd.action, "open_app");
    assert.equal(cmd.args.app, "Messages");
    await fetch(`${srv.base}/api/helper/result`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s1.token, id: cmd.id, ok: true, output: "" }),
    });
    const done = await chatP;
    assert.equal(done.reply, "Opened Messages on your Mac.");
    assert.equal(done.computer_control.connected, true);

    // command queued before poll is delivered immediately
    const chat2 = chat(srv.base, "turn volume up", jar);
    await new Promise((r) => setTimeout(r, 150));
    const cmd2 = await (await fetch(`${srv.base}/api/helper/poll?token=${s1.token}`)).json();
    assert.deepEqual([cmd2.action, cmd2.args.mode], ["volume", "up"]);
    await fetch(`${srv.base}/api/helper/result`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s1.token, id: cmd2.id, ok: true }),
    });
    assert.equal((await chat2).reply, "Turned the volume up on your Mac.");

    // unknown token
    assert.equal((await fetch(`${srv.base}/api/helper/poll?token=nope`)).status, 404);

    // disconnect
    await jar.fetch(`${srv.base}/api/helper/disconnect`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: s1.token }),
    });
    const after = await (await jar.fetch(`${srv.base}/api/helper/status`)).json();
    assert.equal(after.connected, false);
    const p = await (await fetch(`${srv.base}/api/helper/poll?token=${s1.token}`)).json();
    assert.equal(p.disconnect, true);
  } finally {
    await srv.close();
  }
});

test("JJ chat routing when helper is disconnected", async () => {
  const srv = await withServer();
  try {
    const jar = cookieJar();
    const d = await chat(srv.base, "open Spotify", jar, "desktop");
    assert.match(d.reply, /Download Helper/);
    assert.equal(d.helper_prompt, true);
    assert.doesNotMatch(d.reply, /can't|cannot|error/i);
    const ph = await chat(srv.base, "open Spotify", jar, "phone");
    assert.equal(ph.helper_prompt, false);
    assert.equal(ph.reply, "Your MacBook helper isn't connected right now — wake your Mac or open JJ-PA on your laptop to control it remotely.");
  } finally {
    await srv.close();
  }
});

test("helper scripts embed origin", () => {
  const m = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok");
  assert.ok(m.body.includes("SERVER='https://jj-pa.onrender.com'"));
});

// ---------- JM-18: extended Mac controls ----------
import { validateMacArgs, detectGuardedRequest, MAC_ACTIONS } from "../src/mac-commands.js";
import { validateCommand } from "../src/helper.js";

test("extended Mac commands parse from natural language", () => {
  const cases = {
    "create a virtual display": ["virtual_display", "create"],
    "virtual display status": ["virtual_display", "status"],
    "close the virtual display": ["virtual_display", "destroy"],
    "list displays": ["virtual_display", "list_displays"],
    "AirPlay status": ["airplay", "status"],
    "disconnect airplay": ["airplay", "disconnect"],
    "bluetooth status": ["bluetooth", "status"],
    "list bluetooth devices": ["bluetooth", "list_devices"],
    "turn bluetooth off": ["bluetooth", "off"],
    "turn bluetooth on": ["bluetooth", "on"],
    "open control nearby devices": ["nearby_devices", "open"],
    "open iPhone Mirroring": ["iphone_mirroring", "open"],
    "is iPhone Mirroring running": ["iphone_mirroring", "status"],
    "move iPhone Mirroring to the virtual display": ["iphone_mirroring", "move_to_virtual_display"],
    "slide iPhone Mirroring to the main screen": ["iphone_mirroring", "slide_to_main"],
    "close iPhone Mirroring": ["iphone_mirroring", "close"],
    "wifi status": ["wifi", "status"],
    "turn wifi off": ["wifi", "off"],
    "list shortcuts": ["shortcuts", "list"],
    "next song": ["media", "next"],
    "previous track": ["media", "previous"],
    "system info": ["system_info", "summary"],
    "battery level": ["battery", "status"],
    "keep my mac awake": ["battery", "keep_awake"],
  };
  for (const [msg, [action, op]] of Object.entries(cases)) {
    const c = parseComputerCommand(msg);
    assert.ok(c, msg);
    assert.equal(c.action, action, msg);
    assert.equal(c.args.op, op, msg);
  }
  assert.deepEqual(parseComputerCommand("move Safari to the virtual display"), { action: "move_window_to_display", args: { app: "Safari", display: "virtual" } });
  assert.deepEqual(parseComputerCommand("slide Notes to the main display"), { action: "slide_window_to_main", args: { app: "Notes" } });
  assert.deepEqual(parseComputerCommand("tile Notes left"), { action: "tile_window", args: { app: "Notes", position: "left" } });
  assert.deepEqual(parseComputerCommand("turn on dark mode"), { action: "appearance", args: { feature: "dark_mode", value: "on" } });
  assert.deepEqual(parseComputerCommand("brightness up"), { action: "appearance", args: { feature: "brightness", value: "up" } });
  assert.deepEqual(parseComputerCommand("open displays settings"), { action: "settings", args: { pane: "displays" } });
  assert.equal(parseComputerCommand("connect AirPlay to Living Room TV").args.device, "Living Room TV");
  assert.equal(parseComputerCommand("run the Good Morning shortcut").args.name, "Good Morning");
  assert.equal(parseComputerCommand("open iPhone Mirroring in the background").args.background, true);
  // existing commands still work
  assert.deepEqual(parseComputerCommand("open Safari"), { action: "open_app", args: { app: "Safari" } });
  assert.deepEqual(parseComputerCommand("open Messages"), { action: "open_app", args: { app: "Messages" } });
});

test("extended command validation rejects bad ops and injection", () => {
  assert.equal(validateMacArgs("bluetooth", { op: "explode" }), null);
  assert.equal(validateMacArgs("airplay", { op: "connect" }), null);
  assert.equal(validateMacArgs("shortcuts", { op: "run", name: "Good; rm -rf ~" }), null);
  assert.equal(validateMacArgs("bluetooth", { op: "connect", device: "AirPods$(touch x)" }), null);
  assert.equal(validateMacArgs("airplay", { op: "connect", device: "TV`id`" }), null);
  assert.equal(validateMacArgs("settings", { pane: "../../etc" }), null);
  assert.equal(validateMacArgs("move_window_to_display", { app: "Safari; rm -rf ~", display: "virtual" }), null);
  assert.equal(validateMacArgs("tile_window", { app: "Notes", position: "diagonal" }), null);
  assert.equal(validateMacArgs("appearance", { feature: "dark_mode", value: "maybe" }), null);
  assert.deepEqual(validateMacArgs("bluetooth", { op: "connect", device: "AirPods Pro" }), { op: "connect", device: "AirPods Pro" });
  assert.equal(validateCommand({ action: "shell", args: { cmd: "rm -rf ~" } }), null);
  assert.equal(validateCommand({ action: "delete_file", args: {} }), null);
  assert.equal(validateCommand({ action: "download", args: {} }), null);
  assert.equal(validateCommand({ action: "open_app", args: { app: "Safari\"; rm -rf ~" } }), null);
  assert.equal(validateCommand({ action: "open_url", args: { url: "file:///etc/passwd" } }), null);
  for (const a of MAC_ACTIONS) assert.ok(!/delete|remove|download|send/.test(a));
});

test("safety guards block delete, download and send requests", async () => {
  assert.equal(detectGuardedRequest("delete the downloads folder"), "delete");
  assert.equal(detectGuardedRequest("remove all my files"), "delete");
  assert.equal(detectGuardedRequest("rm -rf ~/Desktop"), "delete");
  assert.equal(detectGuardedRequest("download the stl file"), "download");
  assert.equal(detectGuardedRequest("send a message to mom"), "send");
  assert.equal(parseComputerCommand("delete my Documents folder").action, "guarded");

  const srv = await withServer();
  try {
    const jar = cookieJar();
    const d = await chat(srv.base, "delete the downloads folder", jar);
    assert.match(d.reply, /won't delete/);
    assert.equal(d.computer_control.blocked, "delete");
    const dl = await chat(srv.base, "download the stl file", jar);
    assert.match(dl.reply, /won't download/);
    const sm = await chat(srv.base, "send a message to mom", jar);
    assert.match(sm.reply, /won't send/);
  } finally {
    await srv.close();
  }
});

test("Mac helper script contains extended controls and no delete/download commands", async () => {
  const m = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok");
  for (const a of MAC_ACTIONS) assert.ok(m.body.includes(a), a);
  assert.ok(m.body.includes("CGVirtualDisplay"));
  assert.ok(m.body.includes("betterdisplaycli"));
  assert.ok(m.body.includes("SPBluetoothDataType -json"));
  assert.ok(m.body.includes("iPhone Mirroring"));
  assert.ok(!/(^|[\s;&|(])rm\s/m.test(m.body), "no rm");
  assert.ok(!/\brmdir\b|\bwget\b|curl[^\n]*\s-O\b|curl[^\n]*--output/.test(m.body), "no download/delete tools");
  const fs = await import("node:fs");
  fs.writeFileSync("/tmp/jm18-helper.command", m.body);
  execFileSync("bash", ["-n", "/tmp/jm18-helper.command"]);
});

test("extended command roundtrip returns helper output; invalid commands are rejected", async () => {
  const srv = await withServer();
  try {
    const jar = cookieJar();
    const s = await (await jar.fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    await fetch(`${srv.base}/api/helper/register`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s.token, os: "mac", hostname: "Mac Neo" }),
    });
    const chatP = chat(srv.base, "bluetooth status", jar);
    await new Promise((r) => setTimeout(r, 150));
    const cmd = await (await fetch(`${srv.base}/api/helper/poll?token=${s.token}`)).json();
    assert.equal(cmd.action, "bluetooth");
    assert.equal(cmd.args.op, "status");
    await fetch(`${srv.base}/api/helper/result`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: s.token, id: cmd.id, ok: true, output: "Bluetooth is on. Devices: AirPods (connected)." }),
    });
    assert.equal((await chatP).reply, "Bluetooth is on. Devices: AirPods (connected).");

    const bridge = srv.runtime.helper;
    const sess = bridge.get(s.token);
    assert.equal((await bridge.dispatch(sess, { action: "shortcuts", args: { op: "run", name: "x; rm -rf ~" } })).error, "invalid_command");
    assert.equal((await bridge.dispatch(sess, { action: "exec", args: {} })).error, "unsupported_action");
  } finally {
    await srv.close();
  }
});
