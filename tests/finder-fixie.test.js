import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeMemory } from "./helpers.js";
import { Finder, conceptsOf } from "../src/finder.js";
import { Fixie } from "../src/fixie.js";
import { YES, NO } from "../src/jj.js";

describe("finder and fixie", () => {
  let dir;
  let memory;
  let finder;
  let fixie;
  let dog;
  let cook;

  before(async () => {
    ({ dir, memory } = makeMemory());
    await memory.hydrate();
    finder = new Finder(memory, null);
    fixie = new Fixie(memory, null);
    dog = await memory.createConversation();
    await memory.addMessage(dog.id, "user", "I'm thinking about getting a Cockapoo. Are they good family dogs?");
    await memory.addMessage(dog.id, "assistant", "Certainly, sir. Cockapoos are friendly and good with families.");
    cook = await memory.createConversation();
    await memory.addMessage(cook.id, "user", "How do I cook pasta carbonara?");
    await memory.addMessage(cook.id, "assistant", "Of course, sir. Start with eggs and pancetta.");
  });

  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("writes Fixie titles, summaries and keywords", async () => {
    const idx = await fixie.organise(dog.id);
    assert.match(idx.title, /Cockapoo/);
    assert.ok(idx.summary);
    assert.ok(idx.keywords.includes("cockapoo"));
    await fixie.organise(cook.id);
  });

  it("matches Cockapoo to Micro Bernedoodle and suggests a breed comparison", async () => {
    await fixie.organise(dog.id);
    await fixie.organise(cook.id);
    const res = await finder.search("Should I get a Micro Bernedoodle?", null, 5, false);
    assert.ok(res.length, "Finder should find the Cockapoo conversation");
    assert.equal(res[0].id, dog.id);
    assert.equal(res[0].confidence, "strong");
    assert.equal(res.some((r) => r.id === cook.id), false);
    const sug = finder.suggestionFor("Should I get a Micro Bernedoodle?", res);
    assert.equal(sug.text, "Would you like me to compare the two breeds?");
    assert.match(sug.prompt, /Cockapoo/);
    assert.match(sug.prompt, /Bernedoodle/);
  });

  it("returns no match for an unrelated query", async () => {
    const res = await finder.search("What is the weather like on Mars?", null, 5, false);
    assert.deepEqual(res, []);
  });

  it("maps both breed names onto the dog concept", () => {
    assert.equal(conceptsOf("micro bernedoodle").has("dog"), true);
    assert.equal(conceptsOf("Cockapoo").has("dog"), true);
  });

  it("titles a two-breed conversation", async () => {
    const c = await memory.createConversation();
    await memory.addMessage(c.id, "user", "Should I choose a Cockapoo or a Micro Bernedoodle?");
    const idx = await fixie.organise(c.id);
    assert.equal(idx.title, "Choosing Between Cockapoo and Micro Bernedoodle");
  });

  it("detects yes/no save-to-chat replies", () => {
    for (const y of ["yes", "Yes.", "yeah", "sure", "Yes please", "ok"]) assert.equal(YES.test(y), true, y);
    for (const n of ["no", "No.", "nope", "no thanks", "keep it new"]) assert.equal(NO.test(n), true, n);
    for (const x of ["yes but what about food", "no idea what breed", "I know"]) {
      assert.equal(YES.test(x) || NO.test(x), false, x);
    }
  });
});
