import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_NEURAL_VOICE, NEURAL_VOICES, cleanSpeechText, createTts, resolveNeuralVoice } from "../src/tts.js";
import { withServer } from "./helpers.js";

describe("neural TTS", () => {
  it("defaults to J.A.R.V.I.S. and lists only the two v2.2 voices", () => {
    assert.equal(DEFAULT_NEURAL_VOICE, "en-GB-RyanNeural");
    assert.deepEqual(NEURAL_VOICES.map((v) => v.id), [
      "en-GB-RyanNeural",
      "en-US-AndrewMultilingualNeural",
    ]);
    assert.equal(resolveNeuralVoice("nope"), "en-GB-RyanNeural");
    assert.equal(resolveNeuralVoice("en-GB-RyanNeural"), "en-GB-RyanNeural");
    assert.equal(resolveNeuralVoice("en-GB-ThomasNeural"), "en-GB-RyanNeural");
    assert.equal(resolveNeuralVoice("kepler"), "en-US-AndrewMultilingualNeural");
  });

  it("strips markdown and symbols before speaking", async () => {
    assert.equal(cleanSpeechText("**Good day**, sir. #Ready?"), "Good day, sir. Ready?");
    assert.equal(cleanSpeechText("See [Canberra](https://example.com) & more"), "See Canberra more");
    let spoken = "";
    const tts = createTts({
      synthesizeImpl: async (text, voice) => {
        spoken = text;
        return { audio: Buffer.from("ID3jj-pa"), voice, mime: "audio/mpeg" };
      },
    });
    await tts.synthesize("**Hello**, sir! `code`", "en-GB-RyanNeural");
    assert.equal(spoken, "Hello, sir! code");
  });

  it("serves MP3 audio from /api/tts", async () => {
    const ctx = await withServer();
    try {
      const voices = await (await fetch(`${ctx.base}/api/tts/voices`)).json();
      assert.equal(voices.default, "en-GB-RyanNeural");
      const r = await fetch(`${ctx.base}/api/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Good day, sir.", voice: "en-GB-RyanNeural" }),
      });
      assert.equal(r.status, 200);
      assert.match(r.headers.get("content-type") || "", /audio\/mpeg/);
      const buf = Buffer.from(await r.arrayBuffer());
      assert.ok(buf.length > 0);
      const g = await fetch(`${ctx.base}/api/tts?text=${encodeURIComponent("Good day, sir.")}&voice=en-GB-RyanNeural`);
      assert.equal(g.status, 200);
      assert.match(g.headers.get("content-type") || "", /audio\/mpeg/);
      assert.ok(Buffer.from(await g.arrayBuffer()).length > 0);
    } finally {
      await ctx.close();
    }
  });
});
