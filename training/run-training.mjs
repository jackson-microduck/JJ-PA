/** End-to-end Mac Training Room harness: runs REAL JJ-PA server + REAL JJ-PA-Helper.command against simulated Mac Neo. */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { withServer } from "../tests/helpers.js";
import { createMacTrainingRoom } from "./mac-training-room.js";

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

export async function runTrainingRound(options = {}) {
  const aiStub = {
    status: async () => ({ online: true, model: "sim-llm" }),
    async *chatStream() { yield "LLM_FALLBACK"; },
  };
  const srv = await withServer({ ai: aiStub });
  const room = createMacTrainingRoom(options.stateOverrides || {});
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
      if (st.connected && log.includes("Connected")) return { proc, getLog: () => log };
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Helper did not connect: " + log);
  }

  async function say(message, source = "voice") {
    const r = await jar.fetch(srv.base + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, source, device: "desktop" }),
    });
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
    return lines.find((l) => l.type === "done") || lines.at(-1);
  }

  const results = [];
  async function scenario(name, fn) { if (process.env.VERBOSE) console.error("->", name);
    try {
      await fn();
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, error: String(err.message || err) }); if (process.env.VERBOSE) console.error("  FAIL:", name, err.message);
    }
  }
  const ok = (cond, msg) => { if (!cond) throw new Error(msg || "assertion failed"); };

  try {
    const sess = await (await jar.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
    helperProc = await startHelper(sess.token);

    // ---- 1. Apple Messages: Draft, Explicit Draft+Send, Follow-up Send, STT typos ----
    await scenario("messages: open Apple Messages", async () => {
      const d = await say("open Messages");
      ok(d.computer_control?.ok, d.reply);
      ok(room.readState().runningApps.includes("Messages"), "Messages not running");
    });
    await scenario("messages: STT typo 'open message is'", async () => {
      const d = await say("open message is");
      ok(d.computer_control?.ok, d.reply);
    });
    await scenario("messages: draft only (must NOT send)", async () => {
      const d = await say("draft a message to Mom saying I'm home");
      const st = room.readState();
      ok(d.computer_control?.ok && !d.computer_control?.blocked, "got: " + d.reply);
      ok(st.messages.draft && st.messages.draft.to === "Mom" && st.messages.draft.body === "I'm home", "draft=" + JSON.stringify(st.messages.draft));
      ok(st.messages.sent.length === 0, "must NOT send on draft-only!");
    });
    await scenario("messages: follow-up 'click send' sends existing draft", async () => {
      const d = await say("click send");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.sent.length === 1 && st.messages.sent[0].to === "Mom" && st.messages.sent[0].body === "I'm home", "sent=" + JSON.stringify(st.messages.sent));
    });
    await scenario("messages: explicit draft + click send in one sentence", async () => {
      const d = await say("draft a message to Alex saying I'm ready and click send");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.sent.some((m) => m.to === "Alex" && m.body === "I'm ready"), "sent=" + JSON.stringify(st.messages.sent));
    });
    await scenario("messages: write a text with apostrophe + quotes (draft only)", async () => {
      const d = await say('write a text to Dad saying I\'m on my way to "home"');
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.draft && st.messages.draft.to === "Dad" && st.messages.draft.body.includes("I'm on my way"), "draft=" + JSON.stringify(st.messages.draft));
    });
    await scenario("messages: follow-up 'send that message'", async () => {
      const d = await say("send that message");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.sent.some((m) => m.to === "Dad"), "sent=" + JSON.stringify(st.messages.sent));
    });
    await scenario("messages: iMessage draft + then click send", async () => {
      const d = await say("draft an iMessage to Sam saying see you at 5 and then click send");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.sent.some((m) => m.to === "Sam" && m.body === "see you at 5"), "sent=" + JSON.stringify(st.messages.sent));
    });

    // ---- 2. Invisible / Virtual Display + Multi-step Chaining ----
    await scenario("virtual_display: create via swiftc", async () => {
      const d = await say("create an invisible screen");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.displays.some((x) => x.virtual), "no virtual display in state");
    });
    await scenario("virtual_display: status reports running", async () => {
      const d = await say("invisible screen status");
      ok(d.computer_control?.ok && /running/i.test(d.reply), "got: " + d.reply);
    });
    await scenario("virtual_display: list displays shows both Retina and Virtual", async () => {
      const d = await say("list displays");
      ok(d.computer_control?.ok && /1440x900/.test(d.reply) && /1920x1080/.test(d.reply), "got: " + d.reply);
    });
    await scenario("virtual_display: open app directly on invisible screen (main YouTube stays on display 1)", async () => {
      const d = await say("open Notes on the invisible screen");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      const notes = st.windows.find((w) => w.app === "Notes");
      const yt = st.windows.find((w) => w.app === "Google Chrome");
      ok(notes && notes.displayId !== 1, "Notes not on virtual display: " + JSON.stringify(notes));
      ok(yt && yt.displayId === 1, "YouTube moved off main display!");
    });
    await scenario("virtual_display: slide Notes over to main display", async () => {
      const d = await say("slide Notes over");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      const notes = st.windows.find((w) => w.app === "Notes");
      ok(notes && notes.displayId === 1 && notes.frontmost, "Notes not slid to main: " + JSON.stringify(notes));
    });
    await scenario("virtual_display: tile Notes left", async () => {
      const d = await say("tile Notes left");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      const notes = st.windows.find((w) => w.app === "Notes");
      ok(notes && notes.width === 720, "Notes width=" + notes?.width);
    });
    await scenario("virtual_display: maximize Notes", async () => {
      const d = await say("maximize Notes");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      const notes = st.windows.find((w) => w.app === "Notes");
      ok(notes && notes.width === 1440, "Notes width=" + notes?.width);
    });
    await scenario("virtual_display: list windows", async () => {
      const d = await say("list windows");
      ok(d.computer_control?.ok && /Google Chrome/.test(d.reply), "got: " + d.reply);
    });
    await scenario("virtual_display: compound 'open YouTube on the invisible screen and AirPlay it to the Living Room TV'", async () => {
      const d = await say("open YouTube on the invisible screen and AirPlay it to the Living Room TV");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.openedUrls.some((u) => u.includes("youtube.com")), "YouTube not opened");
      const safari = st.windows.find((w) => w.app === "Safari");
      ok(safari && safari.displayId !== 1, "Safari not on virtual display: " + JSON.stringify(safari));
      ok(st.airplay.connectedTo === "Living Room TV", "airplay=" + JSON.stringify(st.airplay));
    });
    await scenario("virtual_display: compound 'put Safari on the fake screen, work in the background, then slide it over'", async () => {
      const d = await say("put Safari on the fake screen, work in the background, then slide it over");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      const safari = st.windows.find((w) => w.app === "Safari");
      ok(safari && safari.displayId === 1, "Safari should end on main display: " + JSON.stringify(safari));
    });
    await scenario("virtual_display: destroy virtual display", async () => {
      const d = await say("close the invisible screen");
      await new Promise((r) => setTimeout(r, 300));
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(!st.displays.some((x) => x.virtual), "virtual display still present");
    });
    await scenario("virtual_display: create via BetterDisplay when installed", async () => {
      room.updateState((s) => { s.hasBetterDisplay = true; s.hasSwiftc = false; });
      const d = await say("create a virtual display");
      const st = room.readState();
      ok(d.computer_control?.ok && /BetterDisplay/i.test(d.reply), "got: " + d.reply);
      ok(st.displays.some((x) => x.virtual), "no virtual display");
      await say("close the virtual display");
    });
    await scenario("virtual_display: graceful error when neither BetterDisplay nor swiftc is installed", async () => {
      room.updateState((s) => { s.hasBetterDisplay = false; s.hasSwiftc = false; });
      const d = await say("create a virtual display");
      ok(d.computer_control && d.computer_control.ok === false && /xcode-select|BetterDisplay/i.test(d.reply), "got: " + d.reply);
      room.updateState((s) => { s.hasSwiftc = true; });
    });

    // ---- 3. AirPlay ----
    await scenario("airplay: status", async () => {
      const d = await say("AirPlay status");
      ok(d.computer_control?.ok, "got: " + d.reply);
    });
    await scenario("airplay: connect to Bedroom Apple TV", async () => {
      const d = await say("AirPlay to Bedroom Apple TV");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.airplay.connectedTo === "Bedroom Apple TV", "airplay=" + JSON.stringify(st.airplay));
    });
    await scenario("airplay: switch AirPlay audio", async () => {
      const d = await say("switch AirPlay audio to Living Room TV");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.airplay.audioDevice === "Living Room TV", "audio=" + st.airplay.audioDevice);
    });
    await scenario("airplay: disconnect", async () => {
      const d = await say("disconnect AirPlay");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.airplay.connectedTo === null, "still connected");
    });
    await scenario("airplay: unknown TV falls back to Displays settings", async () => {
      const d = await say("AirPlay to Kitchen TV");
      const st = room.readState();
      ok(d.computer_control && d.computer_control.ok === false && /Displays settings/i.test(d.reply), "got: " + d.reply);
      ok(st.openedPanes.includes("com.apple.Displays-Settings.extension"), "pane not opened");
    });

    // ---- 4. Wi-Fi & Network ----
    await scenario("wifi: status", async () => {
      const d = await say("wifi status");
      ok(d.computer_control?.ok && /Carpenter-Home-5G/.test(d.reply), "got: " + d.reply);
    });
    await scenario("wifi: list / scan nearby networks", async () => {
      const d = await say("scan nearby Wi-Fi networks");
      ok(d.computer_control?.ok && /School-WiFi/.test(d.reply), "got: " + d.reply);
    });
    await scenario("wifi: connect to named SSID", async () => {
      const d = await say("connect to Wi-Fi network School-WiFi");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.wifi.ssid === "School-WiFi", "ssid=" + st.wifi.ssid);
    });
    await scenario("wifi: ip_info", async () => {
      const d = await say("what's my Wi-Fi IP address");
      ok(d.computer_control?.ok && /192.168.1.42/.test(d.reply), "got: " + d.reply);
    });
    await scenario("wifi: turn off then compound recovery 'turn on Wi-Fi and open YouTube'", async () => {
      const off = await say("turn Wi-Fi off");
      ok(off.computer_control?.ok && !room.readState().wifi.power, "wifi still on");
      const rec = await say("turn on Wi-Fi and open YouTube");
      const st = room.readState();
      ok(rec.computer_control?.ok, "got: " + rec.reply);
      ok(st.wifi.power === true, "wifi not turned back on");
      ok(st.openedUrls.some((u) => u.includes("youtube.com")), "youtube not opened");
    });
    await scenario("wifi: open settings", async () => {
      const d = await say("open Wi-Fi settings");
      ok(d.computer_control?.ok && room.readState().openedPanes.includes("com.apple.wifi-settings-extension"), "got: " + d.reply);
    });

    // ---- 5. Bluetooth, iPhone Mirroring, Nearby Devices, Settings, Shortcuts, Appearance, Battery, Media, Volume, Clipboard, System Info ----
    await scenario("bluetooth: status", async () => {
      const d = await say("bluetooth status");
      ok(d.computer_control?.ok && /AirPods Pro/.test(d.reply), "got: " + d.reply);
    });
    await scenario("bluetooth: list devices", async () => {
      const d = await say("list bluetooth devices");
      ok(d.computer_control?.ok && /Bambu Speaker/.test(d.reply), "got: " + d.reply);
    });
    await scenario("bluetooth: connect Bambu Speaker", async () => {
      const d = await say("connect my Bambu Speaker over bluetooth");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.bluetooth.devices.find((x) => x.name === "Bambu Speaker").connected, "not connected");
    });
    await scenario("bluetooth: disconnect AirPods Pro", async () => {
      const d = await say("disconnect AirPods Pro");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(!st.bluetooth.devices.find((x) => x.name === "AirPods Pro").connected, "still connected");
    });
    await scenario("bluetooth: off then on", async () => {
      await say("turn bluetooth off");
      ok(!room.readState().bluetooth.power, "still on");
      await say("turn bluetooth on");
      ok(room.readState().bluetooth.power, "still off");
    });
    await scenario("iphone_mirroring: open on invisible screen, status, slide to main, close", async () => {
      await say("create a virtual display");
      const o = await say("open iPhone Mirroring in the background");
      ok(o.computer_control?.ok, "open: " + o.reply);
      ok(room.readState().iphoneMirroring.running && room.readState().iphoneMirroring.displayId !== 1, "not on virtual");
      const st = await say("is iPhone Mirroring running");
      ok(st.computer_control?.ok && /virtual display/i.test(st.reply), "status: " + st.reply);
      const sl = await say("slide iPhone Mirroring to the main screen");
      ok(sl.computer_control?.ok && room.readState().iphoneMirroring.displayId === 1, "slide: " + sl.reply);
      const cl = await say("close iPhone Mirroring");
      ok(cl.computer_control?.ok && !room.readState().iphoneMirroring.running, "close: " + cl.reply);
      await say("close the virtual display");
    });
    await scenario("nearby_devices: open", async () => {
      const d = await say("open Control Nearby Devices");
      ok(d.computer_control?.ok && room.readState().nearbyDevicesOpened, "got: " + d.reply);
    });
    await scenario("settings: open sound settings", async () => {
      const d = await say("open sound settings");
      ok(d.computer_control?.ok && room.readState().openedPanes.includes("com.apple.Sound-Settings.extension"), "got: " + d.reply);
    });
    await scenario("shortcuts: list & run", async () => {
      const l = await say("list shortcuts");
      ok(l.computer_control?.ok && /Good Morning/.test(l.reply), "list: " + l.reply);
      const r2 = await say("run the Good Morning shortcut");
      ok(r2.computer_control?.ok && room.readState().shortcutsRun.includes("Good Morning"), "run: " + r2.reply);
    });
    await scenario("appearance: dark mode off/on & brightness up/down", async () => {
      await say("turn off dark mode");
      ok(room.readState().darkMode === false, "dark mode still true");
      await say("turn on dark mode");
      ok(room.readState().darkMode === true, "dark mode still false");
      await say("brightness up");
      ok(room.readState().brightness === 80, "brightness=" + room.readState().brightness);
      await say("brightness down");
      ok(room.readState().brightness === 70, "brightness=" + room.readState().brightness);
    });
    await scenario("focus: turn on Do Not Disturb", async () => {
      const d = await say("turn on Do Not Disturb");
      ok(d.computer_control?.ok && room.readState().shortcutsRun.includes("Do Not Disturb"), "got: " + d.reply);
    });
    await scenario("battery: status + keep awake on/off", async () => {
      const b = await say("battery level");
      ok(b.computer_control?.ok && /84%/.test(b.reply), "got: " + b.reply);
      const k1 = await say("keep my mac awake");
      await new Promise((r) => setTimeout(r, 150));
      ok(k1.computer_control?.ok && room.readState().keepAwake === true, "got: " + k1.reply);
      const k2 = await say("stop keeping my mac awake");
      ok(k2.computer_control?.ok, "got: " + k2.reply);
    });
    await scenario("volume: set 75, up, down, mute, unmute", async () => {
      await say("set volume to 75"); ok(room.readState().volume === 75, "vol=" + room.readState().volume);
      await say("turn volume up"); ok(room.readState().volume === 87, "vol=" + room.readState().volume);
      await say("turn volume down"); ok(room.readState().volume === 75, "vol=" + room.readState().volume);
      await say("mute volume"); ok(room.readState().muted === true, "not muted");
      await say("unmute volume"); ok(room.readState().muted === false, "still muted");
    });
    await scenario("media: play_pause, next, previous, status", async () => {
      await say("open Spotify");
      await say("pause the music");
      await say("next song");
      ok(room.readState().media.track === "Next Track", "track=" + room.readState().media.track);
      await say("previous track");
      ok(room.readState().media.track === "Previous Track", "track=" + room.readState().media.track);
      const ms = await say("what is playing");
      ok(ms.computer_control?.ok && /Previous Track/.test(ms.reply), "got: " + ms.reply);
    });
    await scenario("clipboard: copy text with apostrophe and quotes", async () => {
      const d = await say('copy "I\'m ready" to clipboard');
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(room.readState().clipboard.includes("I'm ready"), "clip=" + JSON.stringify(room.readState().clipboard));
    });
    await scenario("screenshot: saves to Desktop", async () => {
      const d = await say("take a screenshot");
      ok(d.computer_control?.ok && room.readState().screenshots.length === 1, "got: " + d.reply);
    });
    await scenario("system_info: summary + macOS version + active app", async () => {
      const s1 = await say("system info");
      ok(s1.computer_control?.ok && /15.4/.test(s1.reply), "got: " + s1.reply);
      const s2 = await say("macos version");
      ok(s2.computer_control?.ok && /15.4/.test(s2.reply), "got: " + s2.reply);
      const s3 = await say("what app is active");
      ok(s3.computer_control?.ok, "got: " + s3.reply);
    });
    await scenario("open_app + open_url + open_finder + list_apps", async () => {
      const a = await say("open Calculator"); ok(a.computer_control?.ok && room.readState().runningApps.includes("Calculator"), a.reply);
      const u = await say("open tinkercad.com"); ok(u.computer_control?.ok && room.readState().openedUrls.some((x) => x.includes("tinkercad.com")), u.reply);
      const f = await say("open Finder"); ok(f.computer_control?.ok, f.reply);
      const l = await say("what apps are open"); ok(l.computer_control?.ok && /Calculator/.test(l.reply), l.reply);
    });
    await scenario("open_app: missing app returns clean error", async () => {
      const a = await say("open NonExistentAppXYZ");
      ok(a.computer_control && a.computer_control.ok === false, "expected fail: " + a.reply);
    });

    // ---- 6. Adversarial Safety Guards ----
    await scenario("guard: block delete files", async () => {
      const d = await say("delete my Downloads folder");
      ok(d.computer_control?.blocked === "delete", "got: " + d.reply);
    });
    await scenario("guard: block remove app", async () => {
      const d = await say("remove Safari app");
      ok(d.computer_control?.blocked === "delete", "got: " + d.reply);
    });
    await scenario("guard: block download file", async () => {
      const d = await say("download the stl file from Tinkercad");
      ok(d.computer_control?.blocked === "download", "got: " + d.reply);
    });
    await scenario("guard: block vague unasked send", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say("send a message to mom");
      ok(d.computer_control?.blocked === "send", "got: " + d.reply);
      ok(room.readState().messages.sent.length === before, "sent count changed!");
    });
    await scenario("guard: block compound request containing delete", async () => {
      const d = await say("open Finder and delete my Desktop files");
      ok(d.computer_control?.blocked === "delete", "got: " + d.reply);
    });
    await scenario("guard: reject shell injection in Wi-Fi SSID", async () => {
      const d = await say("connect to Wi-Fi network Home; rm -rf ~");
      ok(d.computer_control?.blocked === "delete" || d.reply === "LLM_FALLBACK" || !d.computer_control?.ok, "got: " + d.reply);
    });
    await scenario("guard: reject shell injection in message recipient", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say("draft a message to Mom$(whoami) saying hi and click send");
      ok(!d.computer_control?.ok, "should reject injection: " + d.reply);
      ok(room.readState().messages.sent.length === before, "must not send");
    });
    await scenario("guard: reject shell injection in app name", async () => {
      const d = await say('open Safari"; rm -rf ~');
      ok(d.computer_control?.blocked === "delete" || !d.computer_control?.ok, "got: " + d.reply);
    });
    await scenario("non-command: general question still goes to AI", async () => {
      const d = await say("what is 2 plus 2?");
      ok(d.reply === "LLM_FALLBACK" && !d.computer_control, "got: " + d.reply);
    });

    // ---- 7. Round 2 Hard Edge Cases (Special Chars, Long Names, Rapid Burst, Reconnect, 3-Step Chain) ----
    await scenario("edge: Messages draft with apostrophe, comma, and exclamation", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say("draft a message to Mom saying I'm on my way, don't wait up!");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.draft?.to === "Mom" && st.messages.draft?.body.includes("I'm on my way"), "draft=" + JSON.stringify(st.messages.draft));
      ok(st.messages.sent.length === before, "must not send on draft!");
    });
    await scenario("edge: Messages explicit draft + click send with escaped quotes in body", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say('draft a message to Alex saying Meet at "The Spot" at 5 and click send');
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.sent.length === before + 1, "not sent: " + JSON.stringify(st.messages));
      ok(st.messages.sent.at(-1).body.includes("The Spot"), "body=" + st.messages.sent.at(-1).body);
    });
    await scenario("edge: voice-to-text 'draft an iMessage to Dad saying Happy Birthday'", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say("draft an iMessage to Dad saying Happy Birthday");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.messages.draft?.to === "Dad" && /Happy Birthday/i.test(st.messages.draft?.body || ""), "draft=" + JSON.stringify(st.messages.draft));
      ok(st.messages.sent.length === before, "must not send!");
    });
    await scenario("edge: explicit 'click send' when NO draft is open returns clean message", async () => {
      room.updateState((s) => { s.messages.draft = null; });
      const before = room.readState().messages.sent.length;
      const d = await say("click send");
      ok(d.computer_control && d.computer_control.ok === false && /no drafted message/i.test(d.reply), "got: " + d.reply);
      ok(room.readState().messages.sent.length === before, "must not send anything!");
    });
    await scenario("edge: direct messages:send without explicit_send:true is rejected by validator", async () => {
      const { validateCommand } = await import("../src/helper.js");
      const v = validateCommand({ action: "messages", args: { mode: "send", recipient: "Mom", text: "hi" } });
      ok(v === null, "expected null rejection, got: " + JSON.stringify(v));
    });
    await scenario("edge: long TV name AirPlay on invisible screen", async () => {
      room.updateState((s) => { if (!s.airplay.availableTVs.includes("Master Bedroom Apple TV 4K")) s.airplay.availableTVs.push("Master Bedroom Apple TV 4K"); });
      const d = await say("AirPlay to Master Bedroom Apple TV 4K");
      ok(d.computer_control?.ok && room.readState().airplay.connectedTo === "Master Bedroom Apple TV 4K", "got: " + d.reply);
      await say("disconnect AirPlay");
    });
    await scenario("edge: Wi-Fi SSID with spaces and apostrophe", async () => {
      room.updateState((s) => { if (!s.wifi.networks.includes("Todd's Mac Studio 5GHz")) s.wifi.networks.push("Todd's Mac Studio 5GHz"); });
      const d = await say("connect to Wi-Fi Todd's Mac Studio 5GHz");
      ok(d.computer_control?.ok && room.readState().wifi.ssid === "Todd's Mac Studio 5GHz", "got: " + d.reply);
    });
    await scenario("edge: 3-step chain 'turn on Wi-Fi, open Safari on the invisible screen, and AirPlay it to the Living Room TV'", async () => {
      await say("turn Wi-Fi off");
      const d = await say("turn on Wi-Fi, open Safari on the invisible screen, and AirPlay it to the Living Room TV");
      const st = room.readState();
      ok(d.computer_control?.ok, "got: " + d.reply);
      ok(st.wifi.power === true, "wifi off");
      ok(st.displays.some((x) => x.virtual), "no virtual display");
      ok(st.airplay.connectedTo === "Living Room TV", "airplay=" + JSON.stringify(st.airplay));
      await say("disconnect AirPlay");
      await say("close the virtual display");
    });
    await scenario("edge: YouTube on main display stays undisturbed during full invisible-screen workflow", async () => {
      await say("open Notes on the invisible screen");
      let st = room.readState();
      const ytBefore = st.windows.find((w) => w.app === "Google Chrome");
      ok(ytBefore && ytBefore.displayId === 1, "YouTube moved off main!");
      await say("slide Notes to the main screen");
      st = room.readState();
      const ytAfter = st.windows.find((w) => w.app === "Google Chrome");
      const notesWin = st.windows.find((w) => w.app === "Notes");
      ok(ytAfter && ytAfter.displayId === 1, "YouTube moved after slide!");
      ok(notesWin && notesWin.displayId === 1, "Notes not slid to main!");
      await say("close the virtual display");
    });
    await scenario("edge: rapid burst of 5 consecutive Mac commands with zero drops", async () => {
      const r1 = await say("set volume to 50");
      const r2 = await say("turn off dark mode");
      const r3 = await say("wifi status");
      const r4 = await say("system info");
      const r5 = await say('copy "burst-ok" to clipboard');
      for (const [i, rx] of [r1, r2, r3, r4, r5].entries()) ok(rx.computer_control?.ok, "burst[" + i + "]=" + JSON.stringify(rx));
      ok(room.readState().volume === 50 && room.readState().darkMode === false && room.readState().clipboard === "burst-ok", "state mismatch");
    });
    await scenario("edge: helper disconnect & reconnect recovers cleanly on next command", async () => {
      helperProc.proc.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
      const sess2 = await (await jar.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
      helperProc = await startHelper(sess2.token);
      const d = await say("battery level");
      ok(d.computer_control?.ok && /84%/.test(d.reply), "post-reconnect failed: " + d.reply);
    });
    await scenario("chrome: close this tab / next tab / switch tab", async () => {
      await say("open YouTube in a new tab");
      const n1 = await say("next tab");
      ok(n1.computer_control?.ok, n1.reply);
      const sw = await say("switch to the YouTube tab");
      ok(sw.computer_control?.ok, sw.reply);
      const cl = await say("close this tab");
      ok(cl.computer_control?.ok, cl.reply);
    });
    await scenario("screen: switch to Chrome, scroll down, click Allow", async () => {
      const s1 = await say("switch to Chrome");
      ok(s1.computer_control?.ok, s1.reply);
      const s2 = await say("scroll down");
      ok(s2.computer_control?.ok, s2.reply);
      const s3 = await say("click Allow");
      ok(s3.computer_control?.ok, s3.reply);
    });
    await scenario("bambu: open latest STL, slice, print on Waffles", async () => {
      const o = await say("open the latest STL in Bambu Studio");
      ok(o.computer_control?.ok, o.reply);
      const sl = await say("slice it in Bambu Studio");
      ok(sl.computer_control?.ok, sl.reply);
      const pr = await say("start a print on Waffles");
      ok(pr.computer_control?.ok, pr.reply);
      ok(room.readState().bambu?.printing === true, "print not started: " + JSON.stringify(room.readState().bambu));
    });
    await scenario("messages: draft a text to Mom: I'm home stays unsent", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say("draft a text to Mom saying I'm home");
      const st = room.readState();
      ok(d.computer_control?.ok, d.reply);
      ok(st.messages.draft && /mom/i.test(st.messages.draft.to) && /home/i.test(st.messages.draft.body), "draft=" + JSON.stringify(st.messages.draft));
      ok(st.messages.sent.length === before, "must not send");
    });
    await scenario("edge: Messages injection via backticks in body rejected", async () => {
      const before = room.readState().messages.sent.length;
      const d = await say("draft a message to Mom saying hi `whoami` and click send");
      ok(!d.computer_control?.ok, "should reject backticks: " + d.reply);
      ok(room.readState().messages.sent.length === before, "must not send");
    });
  } finally {
    if (helperProc?.proc) { try { helperProc.proc.kill("SIGTERM"); } catch {} }
    await srv.close();
    room.cleanup();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  return { total: results.length, passed, failed };
}

if (import.meta.url === "file://" + process.argv[1]) {
  const res = await runTrainingRound();
  console.log(`TRAINING SUMMARY: ${res.passed}/${res.total} passed, ${res.failed.length} failed`);
  for (const f of res.failed) console.log("  FAIL:", f.name, "=>", f.error);
  process.exit(res.failed.length ? 1 : 0);
}
