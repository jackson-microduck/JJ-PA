import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("frontend orb and zero idle polling", () => {
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  const js = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "public", "styles.css"), "utf8");
  const orb = fs.readFileSync(path.join(ROOT, "public", "orb.js"), "utf8");

  it("exposes idle/listening/thinking/speaking orb hooks", () => {
    assert.match(html, /data-jj-state="idle"/);
    assert.match(html, /class="jj-orb/);
    assert.match(js, /updateOrbState/);
    for (const st of ["listening", "thinking", "speaking"]) {
      assert.match(css, new RegExp(`data-jj-state="${st}"`));
    }
    assert.match(js, /setSpeaking\(true\)/);
    assert.match(js, /document\.documentElement\.dataset\.jjState = st/);
    assert.match(css, /jj-talk-bars/);
  });

  it("distributes radial voice bars evenly around 360 degrees", () => {
    assert.match(orb, /BAR_COUNT = 36/);
    assert.match(orb, /\(360 \/ BAR_COUNT\) \* i/);
    assert.match(orb, /--deg:' \+ deg \+ 'deg/);
    assert.match(css, /rotate\(var\(--deg\)\)/);
    assert.match(css, /translateZ\(0\)/);
    assert.match(css, /will-change: transform/);
  });

  it("does not poll status or orb state on an idle timer", () => {
    assert.equal(/setInterval\(\s*loadStatus/.test(js), false);
    assert.equal(/setInterval\(\s*updateOrbState/.test(js), false);
    assert.match(js, /EventSource\("\/api\/events"\)/);
    assert.match(js, /Good day\. JJ at your service/);
    assert.doesNotMatch(html, /sir/i);
    assert.match(html, /Hey JJ/);
  });

  it("offers the top-right two-voice picker", () => {
    assert.match(html, /id="voicePicker"/);
    assert.match(html, /J\.A\.R\.V\.I\.S\./);
    assert.match(html, />Kepler</);
    assert.doesNotMatch(html, /previewVoiceBtn|voiceSelect/);
    assert.match(html, /\/voices\.js/);
    assert.match(js, /jj\.voicePreset/);
    assert.match(js, /refreshVoiceSelect/);
    assert.match(js, /setVoicePreset/);
    assert.match(css, /\.voice-picker/);
    assert.match(js, /en-GB-RyanNeural/);
    assert.match(js, /\/api\/tts/);
  });

  it("starts wake-word listening automatically without an enable-mic button", () => {
    assert.equal(/Allow Microphone|Enable Mic/i.test(html), false);
    assert.match(js, /bootWakeWord/);
    assert.match(js, /pointerdown/);
    assert.match(js, /keydown/);
    assert.match(js, /getUserMedia/);
    assert.match(js, /SpeechRecognition \|\| window\.webkitSpeechRecognition/);
    assert.match(html, /id="voiceCallBtn"/);
    assert.match(html, /id="callInterim"/);
    assert.match(html, /id="micBanner"/);
  });

  it("docks the call orb above the composer with hearing ripples", () => {
    assert.match(html, /id="callOrbDock"/);
    assert.match(html, /orb-ripples/);
    assert.match(js, /AnalyserNode|createAnalyser/);
    assert.match(js, /dockCallOrb/);
    assert.match(js, /hideWelcome\(\)/);
    assert.match(css, /\.call-orb-dock/);
    assert.match(css, /orb-ripple/);
    assert.match(js, /appendSources/);
  });

  it("renders bullet lists in assistant replies", () => {
    assert.match(js, /<ul>/);
    assert.match(js, /<li>/);
    assert.match(css, /\.bubble-text ul/);
  });

  it("speaks only during a voice call and cuts audio off when the call ends", () => {
    assert.match(js, /source === "voice" && canSpeakCallReply\(\)/);
    assert.match(js, /state\.inCall = false/);
    assert.match(js, /if \(!state\.inCall && !explicit\)/);
    assert.match(js, /audio\.play\(\)/);
    assert.equal(/Ending the call, sir/.test(js), false);
    assert.match(js, /echoCancellation: true/);
    assert.match(js, /noiseSuppression: true/);
    assert.match(js, /TURN_SILENCE_MS = 500/);
    assert.match(js, /function bargeIn/);
    assert.match(js, /enqueueSpokenChunk/);
    assert.match(js, /cleanForSpeech/);
  });

  it("removes suggestion chips and ignores noise transcripts", () => {
    assert.equal(/id="suggestions"/.test(html), false);
    assert.equal(/showSuggestion|acceptSuggestion/.test(js), false);
    assert.match(js, /alnumCount\(text\) < 2/);
  });

  it("offers a Download Mac App button in the computer-control popup", () => {
    assert.match(html, /id="helperMacAppBtn"/);
    assert.match(html, />Download Mac App</);
    assert.match(html, /href="\/api\/helper\/mac-app"/);
    assert.match(js, /\/api\/helper\/mac-app/);
    assert.match(css, /\.helper-popup-actions/);
  });

  it("filters echo while JJ speaks and allows echo-safe barge-in", () => {
    assert.match(js, /recognition\.abort\(\)/);
    assert.match(js, /classifyEcho/);
    assert.match(js, /readOutputRms/);
    assert.match(js, /callOrbDock/);
    assert.match(js, /e\.code !== "Space"/);
    assert.match(js, /nextChunkEnd/);
    assert.match(js, /\/api\/tts\?stream=true&preset=/);
  });
});
