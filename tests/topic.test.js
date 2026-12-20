import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isCompletelyOffTopic } from "../src/topic.js";
import { OfflineProvider } from "../src/ai/provider.js";
import { readNdjson, withServer } from "./helpers.js";

describe("Fixie off-topic split and auto-return", () => {
  it("treats a cooking question as off-topic in a dog chat", () => {
    const dogs = "I'm thinking about getting a Cockapoo. Are they good family dogs?";
    assert.equal(isCompletelyOffTopic("How do I cook pasta carbonara tonight?", dogs), true);
    assert.equal(isCompletelyOffTopic("Are Cockapoos good with children?", dogs), false);
    assert.equal(isCompletelyOffTopic("thanks", dogs), false);
  });

  it("splits after a sustained off-topic stretch and returns when the topic comes back", async () => {
    const ctx = await withServer({ ai: new OfflineProvider(), offTopicMs: 0 });
    try {
      const created = await (await fetch(`${ctx.base}/api/conversations`, { method: "POST" })).json();
      const origin = created.conversation.id;
      const chat = async (message, cid) => {
        const r = await fetch(`${ctx.base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, conversation_id: cid }),
        });
        return readNdjson(r);
      };
      await chat("I'm thinking about getting a Cockapoo for the family.", origin);
      await chat("How do I cook pasta carbonara tonight?", origin);
      await new Promise((r) => setTimeout(r, 1100));
      const splitEv = await chat("What wine goes with carbonara pasta?", origin);
      const splitDone = splitEv.find((e) => e.type === "done");
      assert.notEqual(splitDone.conversation_id, origin);
      const splitStart = splitEv.find((e) => e.type === "start");
      assert.equal(splitStart.split, true);

      const backEv = await chat("Are Cockapoos still a good family dog?", splitDone.conversation_id);
      const backDone = backEv.find((e) => e.type === "done");
      assert.equal(backDone.conversation_id, origin);
      const backStart = backEv.find((e) => e.type === "start");
      assert.equal(backStart.returned, true);
    } finally {
      await ctx.close();
    }
  });
});
