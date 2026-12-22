import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withServer } from "./helpers.js";
import { parseComputerCommands, buildHelperScript, validateCommand, splitMixedComputerRequest } from "../src/helper.js";
import { cleanSpeechText } from "../src/tts.js";
import { chromeOpenChoice, shouldAskChromeOpen, CHROME_OPEN_QUESTION } from "../src/jj.js";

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

async function chat(base, message, jar) {
  const r = await jar.fetch(base + "/api/chat", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, source: "text", device: "desktop" }),
  });
  const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
  return lines.find((l) => l.type === "done") || lines.at(-1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fake Mac helper: polls, records commands with receive/finish times, answers after delayMs. */
async function startFakeHelper(base, token, { delayMs = 0 } = {}) {
  const log = [];
  const jobs = [];
  let stop = false;
  const loop = (async () => {
    while (!stop) {
      let cmd;
      try { cmd = await (await fetch(base + "/api/helper/poll?token=" + token)).json(); } catch { break; }
      if (stop) break;
      if (!cmd || !cmd.id) continue;
      const entry = { action: cmd.action, args: cmd.args, received: Date.now() };
      log.push(entry);
      const id = cmd.id, action = cmd.action;
      // Execute without blocking the poll loop (the persistent Mac helper runs commands on threads).
      jobs.push((async () => {
        if (delayMs) await sleep(delayMs);
        entry.finished = Date.now();
        await fetch(base + "/api/helper/result", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, id, ok: true, output: action === "battery" ? "Battery is at 80%." : "" }),
        });
      })());
    }
  })();
  return { log, async stop() { stop = true; await loop.catch(() => {}); await Promise.all(jobs); } };
}

async function setup(options = {}) {
  const srv = await withServer(options);
  const jar = cookieJar();
  const s = await (await jar.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
  await fetch(srv.base + "/api/helper/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: s.token, os: "mac", hostname: "Todd's MacBook" }),
  });
  return { srv, jar, token: s.token };
}

test("Todd's app and site aliases parse for open and close", () => {
  const openApp = (app) => [{ action: "open_app", args: { app } }];
  const closeApp = (app, quit = false) => [{ action: "close_app", args: { app, quit } }];
  const chess = [{ action: "open_url", args: { url: "https://www.chess.com/" } }];
  for (const m of ["open up the weather app", "open weather", "open the weather app", "JJ open Weather"]) assert.deepEqual(parseComputerCommands(m), openApp("Weather"), m);
  for (const m of ["open Spotify", "open the spotify app", "open up Spotify"]) assert.deepEqual(parseComputerCommands(m), openApp("Spotify"), m);
  for (const m of ["open Minecraft", "open minecraft launcher"]) assert.deepEqual(parseComputerCommands(m), openApp("Minecraft"), m);
  for (const m of ["open Grokbot", "open Grok Bot", "open grok-bot", "open grok"]) assert.deepEqual(parseComputerCommands(m), openApp("Grok Bot"), m);
  assert.deepEqual(parseComputerCommands("open Roblox"), openApp("Roblox"));
  for (const m of ["open messages", "open iMessages", "open iMessage", "open i messages", "open text messages", "JJ open Messages"]) assert.deepEqual(parseComputerCommands(m), openApp("Messages"), m);
  for (const m of ["open chess", "open chess.com", "open chess dot com", "open the chess website"]) assert.deepEqual(parseComputerCommands(m), chess, m);

  assert.deepEqual(parseComputerCommands("close weather"), closeApp("Weather"));
  assert.deepEqual(parseComputerCommands("close up the weather app"), closeApp("Weather"));
  assert.deepEqual(parseComputerCommands("close Spotify"), closeApp("Spotify"));
  assert.deepEqual(parseComputerCommands("quit Spotify"), closeApp("Spotify", true));
  assert.deepEqual(parseComputerCommands("close Minecraft"), closeApp("Minecraft"));
  assert.deepEqual(parseComputerCommands("close Grok Bot"), closeApp("Grok Bot"));
  assert.deepEqual(parseComputerCommands("close Roblox"), closeApp("Roblox"));
  assert.deepEqual(parseComputerCommands("close the Messages app"), closeApp("Messages"));
  assert.deepEqual(parseComputerCommands("exit Spotify"), closeApp("Spotify", true));
  assert.deepEqual(parseComputerCommands("shut down Spotify"), closeApp("Spotify"));
  assert.deepEqual(parseComputerCommands("close chess"), [{ action: "close_url", args: { host: "chess.com" } }]);
  assert.deepEqual(parseComputerCommands("close chess.com"), [{ action: "close_url", args: { host: "chess.com" } }]);
  assert.deepEqual(parseComputerCommands("close chess dot com"), [{ action: "close_url", args: { host: "chess.com" } }]);
  // existing special closes unchanged
  assert.deepEqual(parseComputerCommands("close iPhone Mirroring"), [{ action: "iphone_mirroring", args: { op: "close" } }]);
  assert.deepEqual(parseComputerCommands("close the virtual display"), [{ action: "virtual_display", args: { op: "destroy" } }]);

  for (const c of [
    { action: "close_app", args: { app: "Roblox" } },
    { action: "close_url", args: { host: "chess.com" } },
    { action: "fullscreen_app", args: { app: "Spotify", value: true } },
  ]) assert.ok(validateCommand(c), c.action);
  assert.equal(validateCommand({ action: "close_app", args: { app: 'Spotify"; rm -rf ~' } }), null);
  assert.equal(validateCommand({ action: "close_url", args: { host: 'x.com"; rm -rf ~' } }), null);
});

test("fullscreen_app parsing uses lastApp context for 'it' / omitted app", () => {
  assert.deepEqual(parseComputerCommands("make Spotify full screen"), [{ action: "fullscreen_app", args: { app: "Spotify", value: true } }]);
  assert.deepEqual(parseComputerCommands("full screen Roblox"), [{ action: "fullscreen_app", args: { app: "Roblox", value: true } }]);
  assert.deepEqual(parseComputerCommands("make it full screen", { lastApp: "Spotify" }), [{ action: "fullscreen_app", args: { app: "Spotify", value: true } }]);
  assert.deepEqual(parseComputerCommands("full screen", { lastApp: "Messages" }), [{ action: "fullscreen_app", args: { app: "Messages", value: true } }]);
  assert.deepEqual(parseComputerCommands("exit full screen", { lastApp: "Messages" }), [{ action: "fullscreen_app", args: { app: "Messages", value: false } }]);
  assert.deepEqual(parseComputerCommands("unfullscreen Spotify"), [{ action: "fullscreen_app", args: { app: "Spotify", value: false } }]);
  assert.deepEqual(parseComputerCommands("make it full screen"), [{ action: "fullscreen_app", args: { app: "", value: true } }]);
});

test("Chrome new tab / new window question parsing", () => {
  assert.deepEqual(parseComputerCommands("open chess in a new tab"), [{ action: "open_url", args: { url: "https://www.chess.com/", mode: "tab", browser: "chrome" } }]);
  assert.deepEqual(parseComputerCommands("open chess.com in a new window"), [{ action: "open_url", args: { url: "https://www.chess.com/", mode: "window", browser: "chrome" } }]);
  assert.deepEqual(parseComputerCommands("open youtube on google"), [{ action: "open_url", args: { url: "https://www.youtube.com/", chrome: true } }]);
  assert.deepEqual(parseComputerCommands("search cats on google"), [{ action: "open_url", args: { url: "https://www.google.com/search?q=cats", chrome: true } }]);
  assert.equal(chromeOpenChoice("new tab"), "tab");
  assert.equal(chromeOpenChoice("keep it in my existing Chrome"), "tab");
  assert.equal(chromeOpenChoice("same window"), "tab");
  assert.equal(chromeOpenChoice("new window"), "window");
  assert.equal(chromeOpenChoice("pull it out"), "window");
  assert.equal(chromeOpenChoice("bring it out"), "window");
  assert.equal(chromeOpenChoice("separate"), "window");
  assert.equal(chromeOpenChoice("what is the weather"), null);
  assert.equal(shouldAskChromeOpen("open chess", parseComputerCommands("open chess")), true);
  assert.equal(shouldAskChromeOpen("open chess in a new tab", parseComputerCommands("open chess in a new tab")), false);
});

test("simple 'Yes.' confirmations end-to-end, and TTS never says dash", async () => {
  const { srv, jar, token } = await setup();
  const helper = await startFakeHelper(srv.base, token);
  try {
    for (const m of ["JJ open Messages", "open up the weather app", "close Roblox", "quit Spotify", "make Spotify full screen"]) {
      const d = await chat(srv.base, m, jar);
      assert.equal(d.reply, "Yes.", m);
      assert.doesNotMatch(d.reply, /—|–| - |dash/i);
    }
    await sleep(100);
    const acts = helper.log.map((e) => e.action + ":" + (e.args.app || e.args.host || ""));
    assert.deepEqual(acts, ["open_app:Messages", "open_app:Weather", "close_app:Roblox", "close_app:Spotify", "fullscreen_app:Spotify"]);
    assert.equal(helper.log[3].args.quit, true);
  } finally {
    await helper.stop();
    await srv.close();
  }
  for (const t of ["Yes — opening Messages", "Yes – opening Messages", "Yes - opening Messages"]) {
    const cleaned = cleanSpeechText(t);
    assert.equal(cleaned, "Yes, opening Messages");
    assert.doesNotMatch(cleaned, /[—–]|\s-\s/);
  }
  const appJs = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const fn = appJs.slice(appJs.indexOf("function cleanForSpeech"), appJs.indexOf("function splitCompleteSentences"));
  assert.match(fn, /\\u2014|—/, "client speech cleanup replaces em dashes");
});

test("Chrome new-tab vs new-window confirmation flow", async () => {
  const { srv, jar, token } = await setup();
  const helper = await startFakeHelper(srv.base, token);
  try {
    let d = await chat(srv.base, "open chess", jar);
    assert.equal(d.reply, CHROME_OPEN_QUESTION);
    assert.equal(helper.log.length, 0, "nothing opens before the choice");
    d = await chat(srv.base, "new tab", jar);
    assert.equal(d.reply, "Yes.");
    await sleep(50);
    assert.deepEqual(helper.log.map((e) => [e.action, e.args.url, e.args.mode]), [["open_url", "https://www.chess.com/", "tab"]]);

    d = await chat(srv.base, "search lofi music on google", jar);
    assert.equal(d.reply, CHROME_OPEN_QUESTION);
    d = await chat(srv.base, "pull it out into a new window", jar);
    assert.equal(d.reply, "Yes.");
    await sleep(50);
    assert.equal(helper.log.at(-1).args.mode, "window");
    assert.match(helper.log.at(-1).args.url, /google\.com\/search\?q=lofi/);

    d = await chat(srv.base, "open chess in a new window", jar);
    assert.equal(d.reply, "Yes.", "explicit choice executes immediately");
    await sleep(50);
    assert.equal(helper.log.at(-1).args.mode, "window");
  } finally {
    await helper.stop();
    await srv.close();
  }
});

test("repeated open of the same app within 60s does not launch a duplicate", async () => {
  const { srv, jar, token } = await setup();
  const helper = await startFakeHelper(srv.base, token);
  try {
    const d1 = await chat(srv.base, "open Roblox", jar);
    assert.equal(d1.reply, "Yes.");
    const d2 = await chat(srv.base, "open Roblox", jar);
    assert.equal(d2.reply, "Opening Roblox faster.");
    await sleep(150);
    assert.deepEqual(helper.log.map((e) => e.args.app), ["Roblox"], "no duplicate open_app dispatched");
    // after closing, opening again is a fresh launch
    assert.equal((await chat(srv.base, "close Roblox", jar)).reply, "Yes.");
    assert.equal((await chat(srv.base, "open Roblox", jar)).reply, "Yes.");
    await sleep(100);
    assert.deepEqual(helper.log.map((e) => e.action), ["open_app", "close_app", "open_app"]);
  } finally {
    await helper.stop();
    await srv.close();
  }
});

test("two independent computer commands run in parallel", async () => {
  const { srv, jar, token } = await setup();
  const helper = await startFakeHelper(srv.base, token, { delayMs: 400 });
  try {
    const t0 = Date.now();
    const d = await chat(srv.base, "open Messages and open Spotify", jar);
    const elapsed = Date.now() - t0;
    assert.equal(d.reply, "Yes.");
    assert.equal(d.computer_control.parallel, true);
    assert.equal(helper.log.length, 2);
    assert.ok(elapsed < 750, "parallel dispatch took " + elapsed + "ms (sequential would be >= 800ms)");
    assert.ok(elapsed < 750, "parallel dispatch took " + elapsed + "ms");

    const d2 = await chat(srv.base, "open Weather and close Roblox", jar);
    assert.equal(d2.reply, "Yes.");
  } finally {
    await helper.stop();
    await srv.close();
  }
});

test("mixed computer action + AI question run in parallel and both are answered", async () => {
  let aiStarted = 0;
  const ai = {
    async status() { return { online: true, model: "mock" }; },
    async *chatStream() { aiStarted = Date.now(); await sleep(500); yield "The capital of Japan is Tokyo."; },
  };
  const { srv, jar, token } = await setup({ ai });
  const helper = await startFakeHelper(srv.base, token, { delayMs: 400 });
  try {
    assert.deepEqual(splitMixedComputerRequest("open Spotify and tell me the capital of Japan").commands, [{ action: "open_app", args: { app: "Spotify" } }]);
    const d = await chat(srv.base, "open Spotify and tell me the capital of Japan", jar);
    assert.match(d.reply, /^Yes\. /);
    assert.match(d.reply, /Tokyo/);
    assert.equal(helper.log.length, 1);
    assert.equal(helper.log[0].args.app, "Spotify");
    assert.ok(aiStarted && aiStarted < helper.log[0].finished, "AI task started while the computer command was still running");
    assert.equal(d.computer_control.ok, true);
  } finally {
    await helper.stop();
    await srv.close();
  }
});

test("Finder and Fixie background helpers still run", async () => {
  const { srv, jar, token } = await setup();
  const helper = await startFakeHelper(srv.base, token);
  try {
    const d = await chat(srv.base, "open Messages and remind me what we talked about", jar);
    assert.match(d.reply, /^Yes\./);
    await sleep(400);
    const conv = srv.runtime.memory.getConversation(d.conversation_id);
    assert.ok(conv, "conversation saved");
    assert.ok(srv.runtime.finder && typeof srv.runtime.finder.search === "function");
    assert.ok(srv.runtime.fixie && typeof srv.runtime.fixie.organise === "function");
    const matches = await srv.runtime.finder.search("remind me what we talked about", d.conversation_id, 5, false);
    assert.ok(Array.isArray(matches));
  } finally {
    await helper.stop();
    await srv.close();
  }
});

test("generated Mac helper: bash syntax, embedded persistent Python syntax, red-X close, fuzzy app map", () => {
  const mac = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok").body;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jjfast-"));
  const file = path.join(dir, "h.command");
  fs.writeFileSync(file, mac);
  execFileSync("bash", ["-n", file]);
  const m = /<<'JJPYB64'\n([\s\S]*?)\nJJPYB64/.exec(mac);
  assert.ok(m, "embedded python present");
  const py = Buffer.from(m[1].replace(/\s+/g, ""), "base64").toString("utf8");
  const pyFile = path.join(dir, "loop.py");
  fs.writeFileSync(pyFile, py);
  execFileSync("python3", ["-m", "py_compile", pyFile]);
  assert.match(py, /http\.client\.HTTPSConnection/);
  assert.match(py, /keep-alive/);
  assert.match(py, /AXCloseButton/);
  assert.match(py, /AXFullScreen/);
  assert.match(py, /def resolve_app/);
  assert.match(py, /\/System\/Applications/);
  assert.match(py, /threading\.Thread\(target=handle/);
  assert.match(mac, /--jj-run/);
  assert.match(mac, /AXCloseButton/);

  // Windows helper includes close support
  const win = buildHelperScript("win", "https://jj-pa.onrender.com", "tok").body;
  const b64 = [...win.matchAll(/%JJB64%" echo ([A-Za-z0-9+\/=]+)/g)].map((x) => x[1]).join("");
  const ps = Buffer.from(b64, "base64").toString("utf16le");
  assert.match(ps, /'close_app'/);
  assert.match(ps, /'close_url'/);
  assert.match(ps, /'fullscreen_app'/);

  // Fuzzy matching of any installed app (simulate a Mac /Applications listing)
  const apps = path.join(dir, "apps");
  fs.mkdirSync(path.join(apps, "Utilities"), { recursive: true });
  for (const n of ["Roblox", "Grok Bot", "Minecraft", "Spotify", "Bambu Studio", "Google Chrome"]) fs.mkdirSync(path.join(apps, n + ".app"));
  fs.mkdirSync(path.join(apps, "Utilities", "Terminal.app"));
  const harness = path.join(dir, "harness.py");
  fs.writeFileSync(harness, "import sys, json\nsys.argv=['x']\n" + py.replace(/APP_DIRS = \[[^\]]*\]/, "APP_DIRS = [" + JSON.stringify(apps) + "]") + "\n");
  const out = execFileSync("python3", ["-c",
    "import runpy,sys,json\ng = runpy.run_path(sys.argv[1], run_name='jjtest')\ng['scan_apps']()\nprint(json.dumps([g['resolve_app'](n)[1] for n in ['roblox','grokbot','Grok Bot','mine craft','spotify','bambustudio','bambu','chrome','terminal','NoSuchApp123']]))",
    harness]).toString().trim();
  assert.deepEqual(JSON.parse(out), ["Roblox", "Grok Bot", "Grok Bot", "Minecraft", "Spotify", "Bambu Studio", "Bambu Studio", "Google Chrome", "Terminal", "NoSuchApp123"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("top-left mic mute button stays intact", () => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
  assert.match(html, /id="micMuteBtn"/);
  assert.match(js, /\$\("micMuteBtn"\)\.onclick/);
  assert.match(css, /mic-mute-btn/);
});
