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
    assert.match(ph.reply, /JJ-PA Helper/);
  } finally {
    await srv.close();
  }
});

test("helper scripts embed origin", () => {
  const m = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok");
  assert.ok(m.body.includes("SERVER='https://jj-pa.onrender.com'"));
});
