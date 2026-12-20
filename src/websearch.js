/** Free live web search: DuckDuckGo + Wikipedia + Google News RSS. No API keys. */

const UA = "JJ-PA/2.2 (personal assistant)";
const DEFAULT_TIMEOUT_MS = 3500;

const SMALL_TALK = /^(?:hi|hello|hey|hiya|thanks|thank you|cheers|good day|good (?:morning|afternoon|evening)|how are you(?: doing)?|how's it going|what's up|who are you|what can you (?:do|help(?: me)? with)|how can you help(?: me)?|what do you do|yes|no|ok|okay|cool|nice|great|good)(?:\s+(?:jj|there|sir|please|today|tonight))*$/i;
const SEARCH_HINT = /\b(?:search|google|look up|latest|news|today|tonight|current|weather|score|price|headline|wikipedia|who is|what is|when did|where is|how many|capital of|population of)\b/i;
const QUESTION = /^(?:who|what|when|where|why|how)\b/i;

export function parseSearchCommand(message) {
  const m = String(message || "").trim().match(/^\/search\s+(.+)/i);
  return m ? m[1].trim() : null;
}

export function needsWebSearch(message) {
  const text = String(message || "").trim();
  if (!text) return false;
  if (parseSearchCommand(text)) return true;
  // Pure arithmetic never needs a web search (it used to return unrelated "sources").
  const arith = text
    .replace(/^(?:hey |hi |hello )?j\.?\s?j\b[,!.\s]*/i, "")
    .replace(/^(?:what(?:'s| is)|calculate|compute|solve|how much is)\s+/i, "");
  if (/^[\d\s.,+\-*/x×÷^%()=?.]+$/i.test(arith) && /\d/.test(arith)) return false;
  if (/\b\d+\s*(?:times|plus|minus|multiplied by|divided by|x)\s*\d+\b/i.test(text)) return false;
  if (/\b(?:what(?:'s| is) the time|time is it|what(?:'s| is) the date|what day is it)\b/i.test(text)) return false;
  const casual = text
    .replace(/^(?:hey|hi|hello|hiya|good day|good (?:morning|afternoon|evening))[,!.\s]*/i, "")
    .replace(/^(?:hey\s+|hi\s+|ok\s+)?j\.?\s?j\b[,!.\s]*/i, "")
    .replace(/[?!.,]+$/g, "")
    .trim();
  if ((!casual || SMALL_TALK.test(casual)) && text.length < 80) return false;
  if (/\bremember that\b/i.test(text)) return false;
  if (SEARCH_HINT.test(text)) return true;
  if (QUESTION.test(text) || /\?\s*$/.test(text)) return true;
  return false;
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTags(s) {
  return decodeEntities(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function safeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.hostname === "duckduckgo.com" && u.searchParams.get("uddg")) {
      return safeHttpUrl(u.searchParams.get("uddg"));
    }
    return u.toString();
  } catch {
    return null;
  }
}

const STOP = new Set(["the", "and", "for", "what", "who", "when", "where", "why", "how", "is", "are", "was", "were", "did", "does", "a", "an", "of", "in", "on", "to", "latest", "news", "today", "search", "hello", "hey", "please", "thanks", "could", "would", "you", "your", "tell", "about", "jjj"]);

function queryTokens(query) {
  return String(query || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

function relevanceScore(query, item) {
  const toks = queryTokens(query);
  if (!toks.length) return 1;
  const hay = `${item.title || ""} ${item.snippet || ""}`.toLowerCase();
  return toks.filter((t) => new RegExp(`\\b${t}\\b`, "i").test(hay)).length;
}

function pushResult(out, item) {
  const url = safeHttpUrl(item.url);
  const title = stripTags(item.title);
  if (!url || !title) return;
  if (out.some((r) => r.url === url)) return;
  out.push({
    title: title.slice(0, 180),
    url,
    snippet: stripTags(item.snippet || "").slice(0, 320),
    source: item.source || "web",
  });
}

async function fetchText(fetchImpl, url, timeoutMs) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: ac.signal,
      headers: { "User-Agent": UA, Accept: "text/html,application/json,application/rss+xml,text/xml,*/*" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function searchDuckDuckGoHtml(fetchImpl, query, timeoutMs) {
  const html = await fetchText(
    fetchImpl,
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    timeoutMs,
  );
  const out = [];
  const blocks = html.split(/class="result__body"|class="result /i).slice(1);
  for (const block of blocks) {
    const link = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/href="([^"]+)"[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const snippet = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/i);
    pushResult(out, {
      url: decodeEntities(link[1]),
      title: link[2],
      snippet: snippet ? snippet[1] : "",
      source: "duckduckgo",
    });
    if (out.length >= 5) break;
  }
  return out;
}

async function searchDuckDuckGoInstant(fetchImpl, query, timeoutMs) {
  const raw = await fetchText(
    fetchImpl,
    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1`,
    timeoutMs,
  );
  const data = JSON.parse(raw);
  const out = [];
  if (data.AbstractText && data.AbstractURL) {
    pushResult(out, {
      title: data.Heading || query,
      url: data.AbstractURL,
      snippet: data.AbstractText,
      source: "duckduckgo",
    });
  }
  for (const topic of data.RelatedTopics || []) {
    const row = topic.Topics ? topic.Topics[0] : topic;
    if (!row) continue;
    pushResult(out, {
      title: row.Text || query,
      url: row.FirstURL,
      snippet: row.Text || "",
      source: "duckduckgo",
    });
    if (out.length >= 4) break;
  }
  return out;
}

async function searchWikipedia(fetchImpl, query, timeoutMs) {
  const raw = await fetchText(
    fetchImpl,
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=1&format=json&srlimit=4`,
    timeoutMs,
  );
  const data = JSON.parse(raw);
  const out = [];
  for (const hit of data?.query?.search || []) {
    const title = hit.title;
    pushResult(out, {
      title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(title).replace(/ /g, "_"))}`,
      snippet: hit.snippet,
      source: "wikipedia",
    });
  }
  return out;
}

async function searchBingRss(fetchImpl, query, timeoutMs) {
  const xml = await fetchText(
    fetchImpl,
    "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(query),
    timeoutMs,
  );
  const out = [];
  for (const item of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = item[1];
    const title = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
    const link = (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1];
    const desc = (block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1];
    pushResult(out, { title, url: decodeEntities(stripTags(link)), snippet: desc, source: "bing" });
    if (out.length >= 5) break;
  }
  return out;
}

async function searchGoogleNews(fetchImpl, query, timeoutMs) {
  const xml = await fetchText(
    fetchImpl,
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-AU&gl=AU&ceid=AU:en`,
    timeoutMs,
  );
  const out = [];
  for (const item of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = item[1];
    const title = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
    const link = (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1];
    const desc = (block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1];
    pushResult(out, { title, url: decodeEntities(stripTags(link)), snippet: desc, source: "news" });
    if (out.length >= 4) break;
  }
  return out;
}

export function formatSearchContext(query, results) {
  if (!results?.length) return "";
  const lines = results.map((r, i) => {
    const snip = r.snippet ? ` — ${r.snippet}` : "";
    return `${i + 1}. ${r.title}${snip}\nURL: ${r.url}`;
  });
  return `Live web search results for “${query}”:\n${lines.join("\n")}\nUse these sources for current facts. If they are not enough, say so briefly. Keep the reply concise.`;
}

export function createWebSearch(fetchImpl = fetch, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  async function search(query) {
    const q = String(query || "").trim();
    if (!q) return { query: q, results: [] };
    const jobs = [
      searchDuckDuckGoHtml(fetchImpl, q, timeoutMs),
      searchDuckDuckGoInstant(fetchImpl, q, timeoutMs),
      searchWikipedia(fetchImpl, q, timeoutMs),
      searchBingRss(fetchImpl, q, timeoutMs),
      searchGoogleNews(fetchImpl, q, timeoutMs),
    ];
    const settled = await Promise.allSettled(jobs);
    let merged = [];
    for (const item of settled) {
      if (item.status !== "fulfilled") continue;
      for (const row of item.value) pushResult(merged, row);
    }
    const qTokens = queryTokens(q);
    const titled = qTokens.length ? merged.filter((row) => qTokens.some((t) => String(row.title || "").toLowerCase().includes(t))) : merged;
    merged = merged.filter((row) => row.source !== "news" || !qTokens.length || qTokens.every((t) => new RegExp("(?<!venture )" + t + "\\b").test(String(row.title || "").toLowerCase())) && !/venture capital|capital punishment/i.test(String(row.title || "")));
    const titled2 = qTokens.length ? merged.filter((row) => qTokens.some((t) => String(row.title || "").toLowerCase().includes(t))) : merged;
    let pool = titled2.length ? titled2 : merged;
    if (qTokens.length >= 2) {
      const strong = pool.filter((row) => qTokens.filter((t) => (String(row.title || "") + " " + String(row.snippet || "")).toLowerCase().includes(t)).length >= 2
        && qTokens.filter((t) => String(row.title || "").toLowerCase().includes(t)).length >= 1);
      if (strong.length) pool = strong;
    }
    const ranked = pool
      .map((row) => ({ row, score: relevanceScore(q, row) }))
      .filter((x) => x.score >= Math.min(2, queryTokens(q).length || 1))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.row);
    return { query: q, results: ranked.slice(0, 6) };
  }

  return { search, needsSearch: needsWebSearch, parseSearchCommand, formatSearchContext };
}
