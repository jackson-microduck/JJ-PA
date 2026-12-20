import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { SYSTEM_PROMPT } from "../src/config.js";

const sandbox = {};
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(new URL("../public/voices.js", import.meta.url), "utf8"), sandbox);
const JJVoices = sandbox.JJVoices;

function voice(partial) {
  return Object.assign({ name: "", lang: "en-US", voiceURI: "", localService: true }, partial);
}

describe("JJ reply style and natural browser voices", () => {
  it("keeps JJ replies simple, concise, and bulleted for multiple asks", () => {
    assert.match(SYSTEM_PROMPT, /simple, clear, and concise/i);
    assert.match(SYSTEM_PROMPT, /never be wordy or overly formal/i);
    assert.match(SYSTEM_PROMPT, /bullet points/i);
    assert.match(SYSTEM_PROMPT, /multiple things/i);
    assert.match(SYSTEM_PROMPT, /Do not address the user as .sir./i);
    assert.doesNotMatch(SYSTEM_PROMPT, /ALWAYS address/i);
    assert.match(SYSTEM_PROMPT, /voice call/i);
    assert.match(SYSTEM_PROMPT, /one or two short sentences/i);
  });

  it("defaults to the most natural available voice and skips robotic ones", () => {
    const voices = [
      voice({ name: "eSpeak English", lang: "en-US", voiceURI: "espeak" }),
      voice({ name: "Microsoft David Desktop", lang: "en-US", voiceURI: "david" }),
      voice({ name: "Google US English", lang: "en-US", voiceURI: "google-us", localService: false }),
      voice({ name: "Google UK English Male", lang: "en-GB", voiceURI: "google-uk", localService: false }),
      voice({ name: "Microsoft Sonia Online (Natural)", lang: "en-GB", voiceURI: "sonia", localService: false }),
      voice({ name: "Microsoft Ryan Online (Natural)", lang: "en-GB", voiceURI: "ryan", localService: false }),
    ];
    const picked = JJVoices.pickDefaultVoice(voices);
    assert.equal(picked.voiceURI, "ryan");
    assert.equal(JJVoices.DEFAULT_NEURAL_VOICE, "en-GB-RyanNeural");
    assert.deepEqual(Array.from(JJVoices.NEURAL_VOICES, (v) => v.label), ["J.A.R.V.I.S.", "Kepler"]);
    assert.equal(JJVoices.NEURAL_VOICES.length, 2);
    const listed = JJVoices.listSelectableVoices(voices).map((v) => v.voiceURI);
    assert.deepEqual(listed.includes("espeak"), false);
    assert.deepEqual(listed.includes("david"), false);
    assert.ok(listed.includes("google-uk"));
    assert.ok(listed.includes("sonia"));
  });

  it("honours a saved natural voice and falls back when it disappears", () => {
    const voices = [
      voice({ name: "Google UK English Male", lang: "en-GB", voiceURI: "google-uk", localService: false }),
      voice({ name: "Google US English", lang: "en-US", voiceURI: "google-us", localService: false }),
    ];
    assert.equal(JJVoices.resolveVoice(voices, "google-us").voiceURI, "google-us");
    assert.equal(JJVoices.resolveVoice(voices, "missing").voiceURI, "google-uk");
  });
});
