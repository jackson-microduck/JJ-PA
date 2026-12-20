import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createWebSearch, needsWebSearch, parseSearchCommand } from "../src/websearch.js";
import { OfflineProvider } from "../src/ai/provider.js";
import { readNdjson, withServer } from "./helpers.js";

describe("free live web search", () => {
  it("detects factual questions and /search commands", () => {
    assert.equal(parseSearchCommand("/search latest mars news"), "latest mars news");
    assert.equal(needsWebSearch("/search weather in Sydney"), true);
    assert.equal(needsWebSearch("What is the capital of Australia?"), true);
    assert.equal(needsWebSearch("who won the cricket today"), true);
    assert.equal(needsWebSearch("hello"), false);
    assert.equal(needsWebSearch("how are you?"), false);
    assert.equal(needsWebSearch("good day"), false);
    assert.equal(needsWebSearch("Hello JJ, what can you help with today?"), false);
    assert.equal(needsWebSearch("hey what's the weather"), true);
    assert.equal(needsWebSearch("Remember that I like tea"), false);
  });

  it("merges DuckDuckGo, Wikipedia and news results from mocked fetch", async () => {
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes("html.duckduckgo.com")) {
        return {
          ok: true,
          text: async () =>
            '<div class="result__body"><a class="result__a" href="https://example.com/sydney">Sydney weather</a><a class="result__snippet">Sunny and 24 degrees.</a></div>',
        };
      }
      if (u.includes("api.duckduckgo.com")) {
        return {
          ok: true,
          text: async () => JSON.stringify({
            Heading: "Sydney",
            AbstractText: "Sydney weather is often mild.",
            AbstractURL: "https://en.wikipedia.org/wiki/Sydney",
            RelatedTopics: [],
          }),
        };
      }
      if (u.includes("wikipedia.org")) {
        return {
          ok: true,
          text: async () => JSON.stringify({
            query: { search: [{ title: "Climate of Sydney", snippet: "Sydney weather is mild" }] },
          }),
        };
      }
      if (u.includes("news.google.com")) {
        return {
          ok: true,
          text: async () =>
            "<rss><channel><item><title>Sydney weather forecast</title><link>https://news.example/sydney</link><description>Clear skies</description></item></channel></rss>",
        };
      }
      return { ok: false, text: async () => "" };
    };
    const web = createWebSearch(fetchImpl, { timeoutMs: 1000 });
    const found = await web.search("Sydney weather");
    assert.ok(found.results.length >= 3);
    assert.ok(found.results.some((r) => r.url.includes("example.com/sydney")));
    assert.ok(found.results.some((r) => r.source === "wikipedia" && /Sydney/.test(r.title)));
    assert.ok(found.results.some((r) => r.source === "news"));
    assert.equal(found.results.some((r) => /^question$/i.test(r.title)), false);
    assert.match(web.formatSearchContext(found.query, found.results), /Live web search results/);
  });

  it("drops search hits that do not match the query", async () => {
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes("wikipedia.org")) {
        return {
          ok: true,
          text: async () => JSON.stringify({
            query: { search: [{ title: "Melanie Lynskey", snippet: "Actress" }] },
          }),
        };
      }
      return { ok: true, text: async () => (u.includes("news.google.com") ? "<rss></rss>" : "{}") };
    };
    const web = createWebSearch(fetchImpl, { timeoutMs: 1000 });
    const found = await web.search("Hello JJ, what can you help with today?");
    assert.deepEqual(found.results, []);
  });

  it("injects search sources into chat replies", async () => {
    const ctx = await withServer({
      ai: new OfflineProvider(),
      webSearch: {
        needsSearch: () => true,
        parseSearchCommand: () => null,
        formatSearchContext: () => "Live web search results for test",
        search: async () => ({
          query: "capital of Australia",
          results: [{ title: "Canberra", url: "https://en.wikipedia.org/wiki/Canberra", snippet: "Capital city", source: "wikipedia" }],
        }),
      },
    });
    try {
      const r = await fetch(`${ctx.base}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "What is the capital of Australia?" }),
      });
      const ev = await readNdjson(r);
      const done = ev.find((e) => e.type === "done");
      assert.equal(done.sources.length, 1);
      assert.equal(done.sources[0].title, "Canberra");
      const conv = await (await fetch(`${ctx.base}/api/conversations/${done.conversation_id}`)).json();
      const assistant = conv.conversation.messages.find((m) => m.role === "assistant");
      assert.equal(assistant.sources[0].url, "https://en.wikipedia.org/wiki/Canberra");
    } finally {
      await ctx.close();
    }
  });
});
