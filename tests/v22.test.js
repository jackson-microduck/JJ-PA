import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { withServer } from "./helpers.js";
import { cleanTranscript } from "../src/transcript.js";
import { VOICE_PRESETS, resolvePreset, createTts } from "../src/tts.js";
import { APP_VERSION } from "../src/config.js";
import { splitDataUrl, NO_VISION_REPLY } from "../src/vision.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const sandbox = { console };
sandbox.globalThis = sandbox;
vm.runInNewContext(read("public/jjvoice.js"), sandbox);
const JV = sandbox.JJVoice;

describe("JJ-PA v2.2 version and cleanup", () => {
  it("reports version 2.6 everywhere and uses only the JJ-PA name", async () => {
    assert.equal(APP_VERSION, "2.6");
    assert.equal(JSON.parse(read("package.json")).version, "2.6.0");
    assert.match(read("public/index.html"), /<title>JJ-PA v2\.6<\/title>/);
    assert.match(read("README.md"), /JJ-PA v2\.6/);
    const ctx = await withServer();
    try {
      const h = await (await fetch(`${ctx.base}/api/health`)).json();
      assert.equal(h.version, "2.6");
      assert.equal(h.app, "JJ-PA");
      const s = await (await fetch(`${ctx.base}/api/status`)).json();
      assert.equal(s.version, "2.6");
      assert.deepEqual(s.voice.presets.map((p) => p.label), ["J.A.R.V.I.S.", "Kepler"]);
    } finally { await ctx.close(); }
    for (const f of ["public/index.html", "public/app.js", "public/voices.js", "render.yaml", "package.json", "README.md", "src/config.js"]) {
      assert.doesNotMatch(read(f), /micro" + "duck/i, f);
    }
    assert.match(read("render.yaml"), /name: jj-pa/);
    assert.match(read("render.yaml"), /plan: free/);
  });

  it("removes the forced 'sir' from prompts, greetings and default replies", () => {
    for (const f of ["public/index.html", "src/config.js", "src/jj.js", "src/app.js", "src/ai/provider.js", "src/auth.js"]) {
      const text = read(f).replace(/YES = .*$/m, "").replace(/NO = .*$/m, "");
      const hits = text.split("\n").filter((l) => /\bsir\b/i.test(l) && !/sir"?,? "certainly"|jj hey sir|do not address|Do not address/i.test(l));
      assert.deepEqual(hits, [], f);
    }
    const app = read("public/app.js");
    assert.doesNotMatch(app, /Yes, sir\?|Good day, sir/);
    assert.match(app, /function stripSir/);
  });
});

describe("JJ-PA v2.2 two-voice presets", () => {
  it("defines J.A.R.V.I.S. and Kepler with the Mac v2.2 prosody", () => {
    assert.deepEqual(Object.keys(VOICE_PRESETS), ["jarvis", "kepler"]);
    assert.equal(VOICE_PRESETS.jarvis.voice, "en-GB-RyanNeural");
    assert.equal(VOICE_PRESETS.jarvis.rate, "+6%");
    assert.equal(VOICE_PRESETS.jarvis.pitch, "-5Hz");
    assert.equal(VOICE_PRESETS.kepler.voice, "en-US-AndrewMultilingualNeural");
    assert.equal(VOICE_PRESETS.kepler.rate, "+0%");
    assert.equal(VOICE_PRESETS.kepler.pitch, "-1Hz");
    assert.equal(resolvePreset(null, null).id, "jarvis");
    assert.equal(resolvePreset("kepler").id, "kepler");
    assert.equal(resolvePreset(undefined, "en-US-AndrewMultilingualNeural").id, "kepler");
  });

  it("passes preset prosody to the TTS engine", async () => {
    const calls = [];
    const tts = createTts({ synthesizeImpl: async (text, voice, prosody) => { calls.push({ text, voice, prosody }); return { audio: Buffer.from("ID3"), voice }; } });
    await tts.synthesize("Hello there", null, "kepler");
    await tts.synthesize("Hello there", null, "jarvis");
    assert.deepEqual(calls[0], { text: "Hello there", voice: "en-US-AndrewMultilingualNeural", prosody: { rate: "+0%", pitch: "-1Hz" } });
    assert.deepEqual(calls[1], { text: "Hello there", voice: "en-GB-RyanNeural", prosody: { rate: "+6%", pitch: "-5Hz" } });
  });

  it("serves /api/tts with a preset and has a silent top-right switcher", async () => {
    const seen = [];
    const ctx = await withServer({ tts: {
      openStream: async (text, voice, preset) => {
        const { Readable } = await import("node:stream");
        seen.push({ voice, preset });
        return { stream: Readable.from([Buffer.from("ID3pa")]), voice: resolvePreset(preset, voice).voice, mime: "audio/mpeg", close() {} };
      },
    } });
    try {
      const r = await fetch(`${ctx.base}/api/tts?stream=true&preset=kepler&text=Hi`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-jj-voice"), "en-US-AndrewMultilingualNeural");
      assert.equal(seen[0].preset, "kepler");
      const v = await (await fetch(`${ctx.base}/api/tts/voices`)).json();
      assert.equal(v.voices.length, 2);
    } finally { await ctx.close(); }
    const html = read("public/index.html");
    const app = read("public/app.js");
    assert.equal((html.match(/<option value=/g) || []).length, 2);
    assert.doesNotMatch(html, /previewVoiceBtn|voiceSelect/);
    assert.match(html, /id="jarvisPolishToggle" checked/);
    const handler = app.slice(app.indexOf('$(“voicePicker”)') >= 0 ? 0 : app.indexOf('$("voicePicker").onchange'));
    const onchange = app.slice(app.indexOf('$("voicePicker").onchange'), app.indexOf('$("voicePicker").onchange') + 120);
    assert.match(onchange, /setVoicePreset/);
    assert.doesNotMatch(onchange, /speak|tts/i);
    const setter = app.slice(app.indexOf("function setVoicePreset"), app.indexOf("function cleanForSpeech"));
    assert.doesNotMatch(setter, /speakText|\/api\/tts|Audio\(/);
    assert.ok(handler.length > 0);
  });
});

describe("JJ-PA v2.2 transcript cleaner, wake word and false wake", () => {
  it("cleans common mishearings on the client and the server", () => {
    const cases = [
      ["open massages", "open messages"],
      ["open row blocks", "open Roblox"],
      ["tell rock bot hello", "tell Grok Bot hello"],
      ["open face time", "open FaceTime"],
      ["hey jay jay", "Hey JJ"],
      ["play you tube", "play YouTube"],
    ];
    for (const [input, want] of cases) {
      assert.equal(JV.cleanTranscript(input), want, input);
      assert.equal(cleanTranscript(input), want, "server " + input);
    }
  });

  it("matches Hey JJ wake variants", () => {
    for (const w of ["hey jj", "jj", "hey jay jay", "hey j j", "hey dj", "Hey JJ, what time is it"]) {
      assert.equal(JV.matchWake(w).matched, true, w);
    }
    assert.equal(JV.matchWake("hey jj what time is it").rest, "what time is it");
    assert.equal(JV.matchWake("what is the weather").matched, false);
  });

  it("detects filler and side-talk false wakes", () => {
    for (const t of ["um", "uh", "yeah", "nothing", "hey mom", "not you"]) assert.equal(JV.isFalseWakeUtterance(t), true, t);
    assert.equal(JV.isFalseWakeUtterance("what time is it"), false);
    const app = read("public/app.js");
    assert.match(app, /__JJ_FALSE_WAKE_MS\) \|\| 5000/);
    assert.match(app, /falseWake: true/);
    assert.match(app, /handleWake\(alts\[idx\], !res\.isFinal\)/);
  });

  it("discards only empty conversations on a false wake", async () => {
    const ctx = await withServer();
    try {
      const c = await (await fetch(`${ctx.base}/api/conversations`, { method: "POST" })).json();
      const d = await (await fetch(`${ctx.base}/api/conversations/${c.conversation.id}/discard`, { method: "POST" })).json();
      assert.equal(d.discarded, c.conversation.id);
      const c2 = await (await fetch(`${ctx.base}/api/conversations`, { method: "POST" })).json();
      await fetch(`${ctx.base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "open massages", conversation_id: c2.conversation.id }) }).then((r) => r.text());
      const d2 = await (await fetch(`${ctx.base}/api/conversations/${c2.conversation.id}/discard`, { method: "POST" })).json();
      assert.equal(d2.discarded, null);
      const conv = await (await fetch(`${ctx.base}/api/conversations/${c2.conversation.id}`)).json();
      assert.equal(conv.conversation.messages[0].content, "open messages");
    } finally { await ctx.close(); }
  });
});

describe("JJ-PA v2.2 camera vision", () => {
  it("splits data URLs", () => {
    assert.deepEqual(splitDataUrl("data:image/png;base64,AAAA"), { mime: "image/png", data: "AAAA" });
    assert.deepEqual(splitDataUrl("BBBB"), { mime: "image/jpeg", data: "BBBB" });
  });

  it("uses free no-key cloud vision when no Gemini/Ollama is configured", async () => {
    const saved = { g: process.env.GEMINI_API_KEY, o: process.env.OLLAMA_URL };
    delete process.env.GEMINI_API_KEY;
    delete process.env.OLLAMA_URL;
    const ctx = await withServer();
    try {
      const empty = await fetch(`${ctx.base}/api/vision`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      assert.equal(empty.status, 400);
      const r = await fetch(`${ctx.base}/api/vision`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Hey JJ, look at this", image_base64: "data:image/jpeg;base64,/9j/AAAA" }),
      });
      assert.equal(r.status, 200);
      const j = await r.json();
      assert.equal(typeof j.reply, "string");
      assert.doesNotMatch(j.reply, /GEMINI_API_KEY/);
      assert.ok(j.conversation_id);
      const st = await (await fetch(`${ctx.base}/api/vision/status`)).json();
      assert.equal(st.available, true);
    } finally {
      await ctx.close();
      if (saved.g) process.env.GEMINI_API_KEY = saved.g;
      if (saved.o) process.env.OLLAMA_URL = saved.o;
    }
  });

  it("adds the camera button, modal and vision triggers", () => {
    const html = read("public/index.html");
    const app = read("public/app.js");
    assert.match(html, /id="cameraBtn"/);
    assert.match(html, /id="cameraModal"/);
    assert.match(html, /id="cameraSnapBtn"/);
    assert.match(html, /\/jjvoice\.js/);
    assert.match(app, /facingMode: "environment"/);
    assert.match(app, /\/api\/vision/);
    assert.match(app, /toDataURL\("image\/jpeg", 0\.7\)/);
    assert.match(app, /Math\.min\(768/);
    for (const t of ["look at this", "what is this", "check my camera", "what am I holding", "look through my camera"]) assert.equal(JV.isVisionTrigger(t), true, t);
  });
});

describe("JJ-PA v2.2 fast voice, barge-in and queued typing", () => {
  const app = read("public/app.js");
  it("commits interim speech after 500 ms with final deduplication", () => {
    assert.match(app, /TURN_SILENCE_MS = 500/);
    assert.match(app, /fromInterimCommit/);
    assert.match(app, /isFinal: true/);
  });
  it("streams the first short sentence and pre-fetches the next clip", () => {
    assert.match(app, /nextChunkEnd/);
    assert.match(app, /prefetchNext\(\)/);
    assert.equal(JV.nextChunkEnd("Sure, I can help you with that today. Here is more", true, false), 37);
  });
  it("uses echo-safe barge-in with a 250 ms grace window", () => {
    assert.match(app, /echoCancellation: true, noiseSuppression: true, autoGainControl: true/);
    assert.match(app, />= 250/);
    assert.equal(JV.classifyEcho("all systems are online", "All systems are online and ready"), "echo");
    assert.equal(JV.classifyEcho("stop stop wait", "All systems are online and ready"), "barge");
  });
  it("speaks only during voice calls and keeps the composer usable while busy", () => {
    assert.match(app, /source === "voice" && canSpeakCallReply\(\)/);
    assert.match(app, /state\.typedQueue\.push/);
    assert.doesNotMatch(app, /sendBtn"\)\.disabled = true/);
  });
});

describe("JJ-PA v2.2 automatic phone version", () => {
  const html = read("public/index.html");
  const css = read("public/styles.css");
  it("auto-detects phones and adds mobile-mode / data-device", () => {
    assert.match(html, /matchMedia\("\(max-width: 768px\)"\)/);
    assert.match(html, /mobile-mode/);
    assert.match(html, /dataset\.device = kind/);
    assert.match(html, /pointer: coarse/);
    assert.doesNotMatch(html, /id="deviceToggle"/);
  });
  it("is polished for iPhone: safe areas, dvh, 16px input, 44px targets", () => {
    assert.match(html, /viewport-fit=cover/);
    assert.match(css, /100dvh/);
    assert.match(css, /env\(safe-area-inset-top\)/);
    assert.match(css, /env\(safe-area-inset-bottom\)/);
    assert.match(css, /body\.mobile-mode \.composer textarea \{\s*font-size: 16px/);
    assert.match(css, /body\.mobile-mode \.cam-btn \{ width: 44px; height: 44px; \}/);
  });
  it("supports Add to Home Screen", async () => {
    assert.match(html, /apple-mobile-web-app-capable/);
    assert.match(html, /apple-mobile-web-app-status-bar-style/);
    assert.match(html, /name="theme-color"/);
    assert.match(html, /rel="manifest"/);
    const manifest = JSON.parse(read("public/manifest.json"));
    assert.equal(manifest.short_name, "JJ-PA");
    assert.equal(manifest.display, "standalone");
    for (const f of ["public/apple-touch-icon.png", "public/icon-192.png", "public/icon-512.png"]) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  });
});
