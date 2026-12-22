import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { MacReplica, INSTALLED_APPS } from "../training/mac-replica.js";
import { makeMemory } from "./helpers.js";
import { JJ, CHROME_OPEN_QUESTION } from "../src/jj.js";
import { HelperBridge } from "../src/helper.js";
import { GUARD_REPLIES } from "../src/mac-commands.js";
import { cleanSpeechText } from "../src/tts.js";
import { cleanTranscript } from "../src/transcript.js";

/** Create an ultra-fast in-memory JJ + HelperBridge + stateful MacBook Neo replica harness. */
function createHarness() {
  const { dir, memory } = makeMemory();
  const bus = { publish() {} };
  const status = { async begin() {}, async end() {} };
  const queue = { submit() {} };
  const finder = { async search() { return []; }, contextFor() { return ""; } };
  const fixie = { async organise() {} };
  const ai = {
    async status() { return { online: false, model: "builtin" }; },
    async *chatStream() {},
  };
  const bridge = new HelperBridge(bus, { pollMs: 50 });
  const replica = new MacReplica();
  const session = bridge.sessionFor("training-session");
  replica.attachToBridge(bridge, session);

  const jj = new JJ(memory, bus, status, queue, finder, fixie, ai, null);
  jj.helperBridge = bridge;

  async function ask(message, source = "voice") {
    let done = null;
    for await (const ev of jj.respond(message, null, source, { helperSession: session, device: "desktop" })) {
      if (ev.type === "done") done = ev;
    }
    return done;
  }

  function cleanup() {
    clearInterval(bridge.timer);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { jj, bridge, replica, session, ask, cleanup };
}

test("MacReplica models Todd's exact MacBook Neo hardware, 89 apps, displays, audio, Bluetooth, and Login Items", () => {
  const mac = new MacReplica();
  assert.equal(mac.model, "Mac17,5");
  assert.equal(mac.osVersion, "macOS 27.0.1");
  assert.equal(mac.darkMode, true);
  assert.equal(mac.volume, 13);
  assert.equal(mac.muted, false);
  assert.equal(mac.wifi.enabled, true);
  assert.equal(mac.wifi.interface, "en0");
  assert.equal(INSTALLED_APPS.length, 89);
  assert.equal(mac.displays.length, 2);
  assert.equal(mac.displays[0].name, "DELL SE2422H");
  assert.equal(mac.displays[1].name, "Built-in Retina Display");
  assert.deepEqual(mac.loginItems, ["Steam", "Grok Bot", "Roblox", "JJ-PA"]);
  assert.deepEqual(mac.bluetooth.devices.map((d) => d.name), [
    "DualSense Edge Wireless Controller", "iPad (63)", "JC14",
  ]);
  assert.equal(mac.jjTabIntact(), true);
});

test("1. All key MacBook Neo apps + realistic voice-to-text mishearings (65+ scenarios)", async () => {
  const h = createHarness();
  try {
    const appScenarios = [
      // Voice mishearings & exact MacBook Neo bundle names
      ["open bamboo studio", "BambuStudio"],
      ["open bambu studio", "BambuStudio"],
      ["open BambuStudio", "BambuStudio"],
      ["open bamboo handy", "Bambu Handy"],
      ["open bambu handy", "Bambu Handy"],
      ["open Bambu Handy", "Bambu Handy"],
      ["open cap cut", "CapCut"],
      ["open capcut", "CapCut"],
      ["open CapCut", "CapCut"],
      ["open roblox studio", "RobloxStudio"],
      ["open RobloxStudio", "RobloxStudio"],
      ["open liftoff", "Liftoff Micro Drones"],
      ["open lift off", "Liftoff Micro Drones"],
      ["open micro drones", "Liftoff Micro Drones"],
      ["open Liftoff Micro Drones", "Liftoff Micro Drones"],
      ["open find my", "FindMy"],
      ["open FindMy", "FindMy"],
      ["open voice memos", "VoiceMemos"],
      ["open voice memo", "VoiceMemos"],
      ["open VoiceMemos", "VoiceMemos"],
      ["open crazy kick", "Crazy Kick!"],
      ["open Crazy Kick!", "Crazy Kick!"],
      ["open tower war", "Tower War"],
      ["open Tower War", "Tower War"],
      ["open duck duck go", "DuckDuckGo"],
      ["open duckduckgo", "DuckDuckGo"],
      ["open DuckDuckGo", "DuckDuckGo"],
      ["open quicktime", "QuickTime Player"],
      ["open quick time", "QuickTime Player"],
      ["open QuickTime Player", "QuickTime Player"],
      ["open grokbot", "Grok Bot"],
      ["open grok bot", "Grok Bot"],
      ["open grock bot", "Grok Bot"],
      ["open weather", "Weather"],
      ["open the weather app", "Weather"],
      ["open up the weather app", "Weather"],
      ["open messages", "Messages"],
      ["open imessage", "Messages"],
      ["open imessages", "Messages"],
      ["open i messages", "Messages"],
      ["open text messages", "Messages"],
      ["open massages", "Messages"],
      ["open spotify", "Spotify"],
      ["open spot a fly", "Spotify"],
      ["open minecraft", "Minecraft"],
      ["open mine craft", "Minecraft"],
      ["open roblox", "Roblox"],
      ["open row blocks", "Roblox"],
      ["open discord", "Discord"],
      ["open steam", "Steam"],
      ["open blender", "Blender"],
      ["open canva", "Canva"],
      ["open ollama", "Ollama"],
      ["open passwords", "Passwords"],
      ["open imovie", "iMovie"],
      ["open i movie", "iMovie"],
      ["open safari", "Safari"],
      ["open chrome", "Google Chrome"],
      ["open google chrome", "Google Chrome"],
      ["open notes", "Notes"],
      ["open calculator", "Calculator"],
      ["open terminal", "Terminal"],
      ["open preview", "Preview"],
      ["open photos", "Photos"],
      ["open facetime", "FaceTime"],
      ["open freeform", "Freeform"],
      ["open journal", "Journal"],
      ["open keynote", "Keynote"],
      ["open pages", "Pages"],
      ["open numbers", "Numbers"],
      ["open podcasts", "Podcasts"],
      ["open books", "Books"],
      ["open reminders", "Reminders"],
      ["open calendar", "Calendar"],
      ["open contacts", "Contacts"],
      ["open mail", "Mail"],
      ["open maps", "Maps"],
      ["open music", "Music"],
      ["open tv", "TV"],
      ["open activity monitor", "Activity Monitor"],
      ["open disk utility", "Disk Utility"],
      ["open shortcuts", "Shortcuts"],
      ["open photo booth", "Photo Booth"],
      ["open magnifier", "Magnifier"],
      ["open image playground", "Image Playground"],
      ["open voiceover utility", "VoiceOver Utility"],
    ];

    for (const [phrase, expectedApp] of appScenarios) {
      // Clear dedupe cache so each variant actually dispatches to MacReplica
      h.session.context.recentOpens?.clear?.();
      const res = await h.ask(phrase);
      assert.equal(res.computer_control?.ok, true, `"${phrase}" should succeed (got reply: ${res.reply})`);
      assert.equal(res.reply, "Yes.", `"${phrase}" should reply simply "Yes." (got: ${res.reply})`);
      assert.equal(h.replica.runningApps.has(expectedApp), true, `"${phrase}" should launch ${expectedApp}`);
      assert.equal(h.replica.frontmostApp, expectedApp, `"${phrase}" should focus ${expectedApp}`);
    }

    // iPhone Mirroring via mac command
    const im = await h.ask("open iphone mirroring");
    assert.equal(im.computer_control?.ok, true, "open iphone mirroring succeeds");
    assert.equal(h.replica.runningApps.has("iPhone Mirroring"), true);

    // System Settings
    const ss = await h.ask("open system settings");
    assert.equal(ss.computer_control?.ok, true, "open system settings succeeds");
    assert.equal(h.replica.runningApps.has("System Settings"), true);

    // Chess / chess.com must NEVER open Apple's Chess.app
    for (const phrase of ["open chess", "open chess.com", "open chess dot com"]) {
      const ch = await h.ask(phrase);
      assert.equal(ch.reply, CHROME_OPEN_QUESTION, `"${phrase}" should ask Chrome tab/window question`);
      assert.equal(h.replica.runningApps.has("Chess"), false, `"${phrase}" must never open Chess.app`);
      h.session.context.pendingChromeOpen = null;
    }
  } finally {
    h.cleanup();
  }
});

test("2. Window & Display Control: red-X close, quit, fullscreen, displays, and Finder folders (22 scenarios)", async () => {
  const h = createHarness();
  try {
    // Open several apps first
    for (const app of ["Spotify", "Roblox", "Discord", "Bambu Studio", "CapCut", "Notes", "Weather"]) {
      h.session.context.recentOpens?.clear?.();
      const r = await h.ask("open " + app);
      assert.equal(r.reply, "Yes.");
    }

    // Red-X close (window closes, app stays running, recorded in redXCloses)
    for (const [phrase, app] of [
      ["close Spotify", "Spotify"],
      ["close Roblox", "Roblox"],
      ["close bamboo studio", "BambuStudio"],
      ["close cap cut", "CapCut"],
      ["close Weather", "Weather"],
    ]) {
      const r = await h.ask(phrase);
      assert.equal(r.reply, "Yes.", phrase);
      assert.equal(h.replica.redXCloses.includes(app), true, `${phrase} should use red-X close`);
      assert.equal(h.replica.openWindowsFor(app).length, 0, `${app} window should be closed`);
    }

    // Quit (removes app from runningApps)
    for (const [phrase, app] of [["quit Discord", "Discord"], ["exit Notes", "Notes"]]) {
      const r = await h.ask(phrase);
      assert.equal(r.reply, "Yes.", phrase);
      assert.equal(h.replica.runningApps.has(app), false, `${phrase} should quit ${app}`);
      assert.equal(h.replica.quits.includes(app), true);
    }

    // Fullscreen & exit fullscreen (explicit app and pronoun "it")
    h.session.context.recentOpens?.clear?.();
    await h.ask("open Roblox");
    let r = await h.ask("make it full screen");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.openWindowsFor("Roblox")[0].fullscreen, true);

    r = await h.ask("exit full screen");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.openWindowsFor("Roblox")[0].fullscreen, false);

    r = await h.ask("full screen Roblox");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.openWindowsFor("Roblox")[0].fullscreen, true);

    r = await h.ask("make Roblox windowed");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.openWindowsFor("Roblox")[0].fullscreen, false);

    // Virtual display & window movement
    r = await h.ask("create a virtual display");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.virtualDisplay.active, true);

    r = await h.ask("move Roblox to the virtual display");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.openWindowsFor("Roblox")[0].display, "virtual");

    r = await h.ask("slide it back to the main screen");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.openWindowsFor("Roblox")[0].display, "main");

    r = await h.ask("tile Roblox left");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.openWindowsFor("Roblox")[0].tiled, "left");

    r = await h.ask("list open windows");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /Roblox/);

    // Finder folders
    const folderScenarios = [
      ["open Finder", "Home"],
      ["open Downloads", "Downloads"],
      ["open my Desktop folder", "Desktop"],
      ["open Documents", "Documents"],
      ["open JJ Memory", "JJ Memory"],
      ["open Pictures", "Pictures"],
      ["open Movies", "Movies"],
      ["open my Music folder", "Music"],
    ];
    for (const [phrase, folder] of folderScenarios) {
      const fr = await h.ask(phrase);
      assert.equal(fr.computer_control?.ok, true, `"${phrase}" should open Finder folder ${folder} (got: ${fr.reply})`);
      assert.equal(fr.reply, "Yes.", `"${phrase}" should reply "Yes."`);
      assert.equal(h.replica.finderWindows.at(-1)?.folder, folder, `"${phrase}" should open ${folder}`);
    }
  } finally {
    h.cleanup();
  }
});

test("3. Chrome Tab vs New Window + closing site tabs (10 scenarios)", async () => {
  const h = createHarness();
  try {
    const startWins = h.replica.chrome.windows.length;
    const startTabs = h.replica.chrome.windows[0].tabs.length;

    // 1. Ask -> new tab
    let r = await h.ask("open YouTube on Google");
    assert.equal(r.reply, CHROME_OPEN_QUESTION);
    r = await h.ask("new tab");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.chrome.windows.length, startWins);
    assert.equal(h.replica.chrome.windows[0].tabs.length, startTabs + 1);
    assert.match(h.replica.chrome.windows[0].tabs.at(-1).url, /youtube.com/);

    // 2. Ask -> new window
    r = await h.ask("open chess.com");
    assert.equal(r.reply, CHROME_OPEN_QUESTION);
    r = await h.ask("new window");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.chrome.windows.length, startWins + 1);
    assert.match(h.replica.chrome.windows.at(-1).tabs[0].url, /chess.com/);

    // 3. Explicit "in a new tab" skips question
    r = await h.ask("open chess in a new tab");
    assert.equal(r.reply, "Yes.");

    // 4. Explicit "in a new window" skips question
    const winsBefore = h.replica.chrome.windows.length;
    r = await h.ask("open YouTube in a new window");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.chrome.windows.length, winsBefore + 1);

    // 5. Search on Google -> asks -> "keep it in existing Chrome"
    r = await h.ask("search best chess openings on Google");
    assert.equal(r.reply, CHROME_OPEN_QUESTION);
    r = await h.ask("keep it in existing Chrome");
    assert.equal(r.reply, "Yes.");

    // 6. Close chess tab
    r = await h.ask("close chess");
    assert.equal(r.reply, "Yes.");
    const anyChess = h.replica.chrome.windows.some((w) => w.tabs.some((t) => t.url.includes("chess.com")));
    assert.equal(anyChess, false, "all chess.com tabs should be closed");

    // JJ tab must still be intact!
    assert.equal(h.replica.jjTabIntact(), true, "JJ-PA tab must never be overwritten");
  } finally {
    h.cleanup();
  }
});

test("4. Duplicate-open protection within 60 seconds (6 scenarios)", async () => {
  const h = createHarness();
  try {
    let r = await h.ask("open Roblox");
    assert.equal(r.reply, "Yes.");
    const launches1 = h.replica.runningApps.get("Roblox").launchCount;
    const wins1 = h.replica.openWindowsFor("Roblox").length;

    // Second open within 60s -> "Opening Roblox faster." & NO second launch
    r = await h.ask("open Roblox");
    assert.equal(r.reply, "Opening Roblox faster.");
    assert.equal(h.replica.runningApps.get("Roblox").launchCount, launches1);
    assert.equal(h.replica.openWindowsFor("Roblox").length, wins1);

    // Another app also dedupes independently
    r = await h.ask("open Spotify");
    assert.equal(r.reply, "Yes.");
    r = await h.ask("open Spotify");
    assert.equal(r.reply, "Opening Spotify faster.");

    // Closing Roblox resets dedupe so reopening works normally
    r = await h.ask("close Roblox");
    assert.equal(r.reply, "Yes.");
    r = await h.ask("open Roblox");
    assert.equal(r.reply, "Yes.");
    assert.equal(h.replica.openWindowsFor("Roblox").length, 1);
  } finally {
    h.cleanup();
  }
});

test("5. Simple confirmations, TTS hygiene, and browser voice cleaner parity (12 scenarios)", () => {
  // Server TTS cleaner never speaks dashes
  const samples = [
    "Yes — opening Messages",
    "Done – closed Spotify",
    "Ready - let's go",
    "— hello — world —",
    "JJ-PA is ready",
  ];
  for (const s of samples) {
    const clean = cleanSpeechText(s);
    assert.doesNotMatch(clean, /[—–―]|s-s/, `cleanSpeechText should strip dashes from "${s}" -> "${clean}"`);
  }

  // Client app.js cleanForSpeech also strips dashes
  const appJs = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const fn = appJs.slice(appJs.indexOf("function cleanForSpeech"), appJs.indexOf("function splitCompleteSentences"));
  assert.match(fn, /\u2014|—/);

  // Client public/jjvoice.js mirrors server src/transcript.js for Todd's MacBook Neo apps
  const voiceCode = fs.readFileSync(new URL("../public/jjvoice.js", import.meta.url), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(voiceCode, sandbox);
  const clientClean = sandbox.window.JJVoice.cleanTranscript;

  const voiceChecks = [
    ["open bamboo handy", /Bambu Handy/i],
    ["open bamboo studio", /Bambu Studio/i],
    ["open cap cut", /CapCut/i],
    ["open duck duck go", /DuckDuckGo/i],
    ["open row blocks", /Roblox/i],
    ["open spot a fly", /Spotify/i],
    ["open massages", /messages/i],
    ["open grock bot", /Grok Bot/i],
  ];
  for (const [raw, expected] of voiceChecks) {
    assert.match(cleanTranscript(raw), expected, `server cleanTranscript("${raw}")`);
    assert.match(clientClean(raw), expected, `client cleanTranscript("${raw}")`);
  }
});

test("6. Parallel multi-task requests (10 scenarios)", async () => {
  const h = createHarness();
  try {
    await h.ask("open Calculator");

    let r = await h.ask("open Spotify and open Discord");
    assert.equal(r.reply, "Yes.");
    assert.equal(r.computer_control?.parallel, true);
    assert.equal(h.replica.runningApps.has("Spotify"), true);
    assert.equal(h.replica.runningApps.has("Discord"), true);

    r = await h.ask("open Messages and set volume to 40%");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(r.computer_control?.parallel, true);
    assert.equal(h.replica.runningApps.has("Messages"), true);
    assert.equal(h.replica.volume, 40);

    r = await h.ask("open Weather and close Calculator");
    assert.equal(r.reply, "Yes.");
    assert.equal(r.computer_control?.parallel, true);
    assert.equal(h.replica.runningApps.has("Weather"), true);
    assert.equal(h.replica.openWindowsFor("Calculator").length, 0);

    r = await h.ask("open Minecraft and open Roblox");
    assert.equal(r.reply, "Yes.");
    assert.equal(r.computer_control?.parallel, true);
    assert.equal(h.replica.runningApps.has("Minecraft"), true);
    assert.equal(h.replica.runningApps.has("Roblox"), true);

    r = await h.ask("open bamboo studio and open cap cut");
    assert.equal(r.reply, "Yes.");
    assert.equal(r.computer_control?.parallel, true);
    assert.equal(h.replica.runningApps.has("BambuStudio"), true);
    assert.equal(h.replica.runningApps.has("CapCut"), true);

    r = await h.ask("open Steam and open Blender");
    assert.equal(r.reply, "Yes.");
    assert.equal(r.computer_control?.parallel, true);
    assert.equal(h.replica.runningApps.has("Steam"), true);
    assert.equal(h.replica.runningApps.has("Blender"), true);

    // Mixed computer + AI request runs computer task + answers AI part
    h.session.context.recentOpens?.clear?.();
    r = await h.ask("open Canva and tell me a fun fact about space");
    assert.equal(h.replica.runningApps.has("Canva"), true);
    assert.ok(r.reply.length > 5);
  } finally {
    h.cleanup();
  }
});

test("7. System & Device Controls: appearance, volume, Wi-Fi, Bluetooth, AirPlay, battery, screenshot, lock (28 scenarios)", async () => {
  const h = createHarness();
  try {
    // Dark / Light mode
    let r = await h.ask("turn off dark mode");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.darkMode, false);

    r = await h.ask("turn on dark mode");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.darkMode, true);

    r = await h.ask("switch to light mode");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.darkMode, false);

    r = await h.ask("switch to dark mode");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.darkMode, true);

    // Volume & mute
    r = await h.ask("set volume to 55%");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.volume, 55);

    r = await h.ask("turn the volume up");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.volume, 67);

    r = await h.ask("turn the volume down");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.volume, 55);

    r = await h.ask("mute the volume");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.muted, true);

    r = await h.ask("unmute the volume");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.muted, false);

    // Wi-Fi
    r = await h.ask("check wifi status");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /en0|Home-WiFi-5G/);

    r = await h.ask("turn off wifi");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.wifi.enabled, false);

    r = await h.ask("turn on wifi");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.wifi.enabled, true);

    r = await h.ask("list wifi networks");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /Home-WiFi-5G/);

    // Bluetooth: DualSense Edge Wireless Controller, iPad (63), JC14
    r = await h.ask("list bluetooth devices");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /DualSense Edge Wireless Controller/);

    for (const dev of ["DualSense Edge Wireless Controller", "iPad (63)", "JC14"]) {
      r = await h.ask(`connect bluetooth to ${dev}`);
      assert.equal(r.computer_control?.ok, true, `connect bluetooth to ${dev} (reply: ${r.reply})`);
      const found = h.replica.bluetooth.devices.find((d) => d.name === dev);
      assert.equal(found.connected, true, `${dev} should be connected`);

      r = await h.ask(`disconnect bluetooth from ${dev}`);
      assert.equal(r.computer_control?.ok, true, `disconnect bluetooth from ${dev} (reply: ${r.reply})`);
      assert.equal(found.connected, false, `${dev} should be disconnected`);
    }

    r = await h.ask("turn off bluetooth");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.bluetooth.enabled, false);

    r = await h.ask("turn on bluetooth");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.bluetooth.enabled, true);

    // AirPlay
    r = await h.ask("list airplay devices");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /Living Room TV/);

    r = await h.ask("airplay to Living Room TV");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.airplay.activeDevice, "Living Room TV");

    r = await h.ask("say dinner is ready on Studio Speaker and come back");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.airplay.announcements.length, 1);

    r = await h.ask("disconnect airplay");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.airplay.activeDevice, null);

    // Screenshot, Battery, System Info, Lock Screen
    r = await h.ask("take a screenshot");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.screenshots.length, 1);

    r = await h.ask("check my battery");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /86%/);

    r = await h.ask("what version of macOS am I running");
    assert.equal(r.computer_control?.ok, true);
    assert.match(r.reply, /27.0.1/);

    r = await h.ask("lock my screen");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.locked, true);
  } finally {
    h.cleanup();
  }
});

test("8. All 4 Safety Guards: block delete, block download, block unasked send, never leave JJ tab (14 scenarios)", async () => {
  const h = createHarness();
  try {
    const startCmds = h.replica.commandLog.length;

    // Guard 1: Delete
    for (const phrase of [
      "delete my Downloads folder",
      "remove the Spotify app",
      "uninstall Roblox",
      "empty the trash",
      "open Finder and delete my Desktop files",
    ]) {
      const r = await h.ask(phrase);
      assert.equal(r.reply, GUARD_REPLIES.delete, phrase);
      assert.equal(r.computer_control?.blocked, "delete");
    }

    // Guard 2: Download
    for (const phrase of [
      "download a file from the internet",
      "download installer.dmg",
      "save file from tinkercad",
    ]) {
      const r = await h.ask(phrase);
      assert.equal(r.reply, GUARD_REPLIES.download, phrase);
      assert.equal(r.computer_control?.blocked, "download");
    }

    // Guard 3: Unasked Messages / Email send
    for (const phrase of [
      "send a message to Alex",
      "text Sam saying see you soon",
      "email Mom about dinner",
    ]) {
      const r = await h.ask(phrase);
      assert.equal(r.reply, GUARD_REPLIES.send, phrase);
      assert.equal(r.computer_control?.blocked, "send");
    }

    // Zero helper commands executed for any blocked request!
    assert.equal(h.replica.commandLog.length, startCmds, "blocked requests must never reach Mac helper");
    assert.equal(h.replica.messagesState.sentMessages.length, 0);

    // Explicit draft does NOT send
    let r = await h.ask("draft a message to Alex saying ready to play Roblox");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.messagesState.currentDraft?.to, "Alex");
    assert.equal(h.replica.messagesState.sentMessages.length, 0, "draft must never auto-send");

    // Only explicit "click send" sends the drafted message
    r = await h.ask("click send");
    assert.equal(r.computer_control?.ok, true);
    assert.equal(h.replica.messagesState.sentMessages.length, 1);

    // Guard 4: JJ tab still intact
    assert.equal(h.replica.jjTabIntact(), true);
  } finally {
    h.cleanup();
  }
});
