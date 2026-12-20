/**
 * Finder — background conversation search.
 * TF-IDF cosine similarity plus concept clusters so "Cockapoo" matches "Micro Bernedoodle".
 */

export const STOPWORDS = new Set(`
a about above after again against all am an and any are aren't as at be because been before being below between
both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from
further had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his
how how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more most mustn't my myself no nor not
of off on once only or other ought our ours ourselves out over own same shan't she she'd she'll she's should
shouldn't so some such than that that's the their theirs them themselves then there there's these they they'd
they'll they're they've this those through to too under until up very was wasn't we we'd we'll we're we've were
weren't what what's when when's where where's which while who who's whom why why's with won't would wouldn't you
you'd you'll you're you've your yours yourself yourselves jj hey sir please thanks thank ok okay yes yeah want
would like get getting got tell know think really just also im ive dont cant whats going need
`.trim().split(/\s+/));

export const CONCEPTS = {
  dog: ["dog", "dogs", "puppy", "puppies", "pup", "breed", "breeds", "canine", "doodle", "cockapoo", "bernedoodle",
    "bernedoodles", "goldendoodle", "labradoodle", "cavapoo", "maltipoo", "poodle", "labrador", "retriever",
    "golden", "beagle", "bulldog", "husky", "corgi", "dachshund", "shepherd", "pomeranian", "shih", "maltese",
    "spaniel", "terrier", "chihuahua", "boxer", "rottweiler", "doberman", "dalmatian", "pug", "collie",
    "aussie", "bernese", "havanese", "bichon", "yorkie", "schnauzer", "mastiff", "great dane", "kennel"],
  cat: ["cat", "cats", "kitten", "kittens", "feline", "tabby", "siamese", "persian", "ragdoll", "maine coon"],
  pet: ["pet", "pets", "hamster", "rabbit", "bird", "parrot", "fish", "turtle", "guinea pig", "vet", "veterinarian"],
  car: ["car", "cars", "vehicle", "truck", "suv", "sedan", "tesla", "toyota", "honda", "ford", "bmw", "driving",
    "engine", "tires", "motorcycle", "hybrid", "electric car"],
  computer: ["computer", "laptop", "macbook", "mac", "pc", "windows", "keyboard", "monitor", "cpu", "gpu", "ram",
    "ssd", "software", "app", "application", "install", "browser", "iphone", "phone", "ipad", "tablet"],
  programming: ["code", "coding", "programming", "python", "javascript", "html", "css", "java", "bug", "debug",
    "function", "script", "developer", "github", "api", "algorithm"],
  ai: ["ai", "artificial intelligence", "chatbot", "assistant", "ollama", "model", "llm", "jarvis", "machine learning"],
  food: ["food", "recipe", "cook", "cooking", "dinner", "lunch", "breakfast", "pizza", "pasta", "burger", "chicken",
    "restaurant", "meal", "bake", "baking", "dessert", "cake", "snack", "eat", "sushi", "taco"],
  school: ["school", "homework", "class", "teacher", "exam", "test", "study", "studying", "math", "maths", "algebra",
    "geometry", "calculus", "science", "history", "essay", "grade", "college", "university", "project"],
  game: ["game", "games", "gaming", "minecraft", "fortnite", "roblox", "xbox", "playstation", "nintendo", "switch",
    "pokemon", "zelda", "steam", "controller", "level"],
  sport: ["sport", "sports", "soccer", "football", "basketball", "baseball", "tennis", "golf", "hockey", "swim",
    "swimming", "running", "practice", "coach", "team", "league", "tournament"],
  travel: ["travel", "trip", "vacation", "flight", "flights", "hotel", "airport", "beach", "disney", "visit",
    "holiday", "cruise", "road trip", "destination"],
  money: ["money", "budget", "price", "cost", "buy", "buying", "purchase", "save", "saving", "dollar", "dollars",
    "expensive", "cheap", "bank", "allowance"],
  health: ["health", "doctor", "sick", "medicine", "exercise", "workout", "gym", "fitness", "sleep", "diet",
    "injury", "dentist", "allergy", "allergies", "allergic"],
  music: ["music", "song", "songs", "guitar", "piano", "drums", "band", "album", "singer", "playlist", "concert"],
  movie: ["movie", "movies", "film", "films", "show", "series", "netflix", "watch", "episode", "actor", "cinema",
    "tv", "anime"],
  book: ["book", "books", "novel", "read", "reading", "author", "chapter", "story", "comic", "manga"],
  weather: ["weather", "rain", "snow", "sunny", "storm", "forecast", "temperature", "cold", "hot", "cloudy"],
  home: ["house", "home", "room", "bedroom", "garden", "yard", "furniture", "apartment", "cleaning", "kitchen"],
  family: ["family", "mom", "dad", "mother", "father", "brother", "sister", "parents", "grandma", "grandpa",
    "cousin", "birthday"],
  work: ["work", "job", "career", "business", "interview", "resume", "office", "boss", "company"],
  science: ["space", "planet", "planets", "star", "stars", "moon", "rocket", "nasa", "physics", "chemistry",
    "biology", "atom", "dinosaur", "dinosaurs", "volcano", "ocean"],
};

const TERM_TO_CONCEPTS = {};
for (const [concept, terms] of Object.entries(CONCEPTS)) {
  for (const term of terms) {
    if (!TERM_TO_CONCEPTS[term]) TERM_TO_CONCEPTS[term] = new Set();
    TERM_TO_CONCEPTS[term].add(concept);
  }
}

export const DOG_BREEDS = CONCEPTS.dog.filter(
  (t) => !["dog", "dogs", "puppy", "puppies", "pup", "breed", "breeds", "canine", "kennel", "doodle"].includes(t),
);

const WORD = /[a-z0-9][a-z0-9'\-]*/g;

export function stem(w) {
  for (const suf of ["ing", "ies", "es", "s", "ed"]) {
    if (w.length > suf.length + 3 && w.endsWith(suf)) {
      if (suf === "ies") return `${w.slice(0, -3)}y`;
      if (suf === "s" && w.endsWith("ss")) return w;
      return w.slice(0, -suf.length);
    }
  }
  return w;
}

export function tokenize(text) {
  const words = String(text || "").toLowerCase().replace(/’/g, "'").match(WORD) || [];
  const out = [];
  for (let w of words) {
    w = w.replace(/^['-]+|['-]+$/g, "");
    if (!w || STOPWORDS.has(w) || w.length < 2) continue;
    out.push(stem(w));
  }
  return out;
}

export function conceptsOf(text) {
  const low = ` ${String(text || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ")} `;
  const found = new Set();
  for (const [term, cs] of Object.entries(TERM_TO_CONCEPTS)) {
    if (low.includes(` ${term} `) || low.includes(` ${term}s `)) {
      for (const c of cs) found.add(c);
    }
  }
  if (/\b\w*doodle/.test(low)) found.add("dog");
  if (found.has("dog") || found.has("cat")) found.add("pet");
  return found;
}

export function breedsIn(text) {
  const low = ` ${String(text || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ")} `;
  const hits = [];
  for (const b of DOG_BREEDS) {
    if (low.includes(` ${b} `) || low.includes(` ${b}s `)) hits.push(b);
  }
  const doodleHits = [...low.matchAll(/\b((?:micro |mini |toy |medium |standard )?\w*doodle)s?\b/g)].map((x) => x[1].trim());
  for (const m of doodleHits) {
    if (m && m !== "doodle" && !hits.includes(m)) hits.push(m);
  }
  return hits.filter((h) => !hits.some((o) => h !== o && o.includes(h)));
}

export function pretty(term) {
  return String(term).split(/\s+/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
}

function tfidfVectors(texts) {
  const toks = texts.map(tokenize);
  const n = toks.length;
  const df = new Map();
  for (const t of toks) {
    for (const w of new Set(t)) df.set(w, (df.get(w) || 0) + 1);
  }
  return toks.map((t) => {
    const tf = new Map();
    for (const w of t) tf.set(w, (tf.get(w) || 0) + 1);
    const v = {};
    for (const [w, c] of tf.entries()) {
      v[w] = (1 + Math.log(c)) * (Math.log((1 + n) / (1 + (df.get(w) || 0))) + 1);
    }
    const norm = Math.sqrt(Object.values(v).reduce((a, x) => a + x * x, 0)) || 1;
    for (const w of Object.keys(v)) v[w] /= norm;
    return v;
  });
}

function cosine(a, b) {
  if (Object.keys(a).length > Object.keys(b).length) [a, b] = [b, a];
  let sum = 0;
  for (const [w, x] of Object.entries(a)) sum += x * (b[w] || 0);
  return sum;
}

export class Finder {
  constructor(memory, ai = null) {
    this.memory = memory;
    this.ai = ai;
    this.STRONG = 0.34;
    this.UNCERTAIN = 0.16;
  }

  documents(excludeId) {
    const indexes = this.memory.allIndexes();
    const docs = [];
    for (const conv of this.memory.allConversations()) {
      if (conv.id === excludeId) continue;
      const idx = indexes[conv.id] || {};
      const msgs = (conv.messages || []).map((m) => m.content || "").join(" ");
      const userMsgs = (conv.messages || []).filter((m) => m.role === "user").map((m) => m.content || "");
      const text = [idx.title || "", conv.title || "", idx.summary || "", (idx.keywords || []).join(" "), msgs].join(" ");
      docs.push({
        id: conv.id,
        title: idx.title || conv.title || "Untitled",
        summary: idx.summary || "",
        text,
        user_text: userMsgs.join(" "),
        updated_at: conv.updated_at,
      });
    }
    return docs;
  }

  async search(query, excludeId = null, limit = 5, useAi = true) {
    const docs = this.documents(excludeId);
    if (!docs.length || !String(query || "").trim()) return [];
    const vecs = tfidfVectors([query, ...docs.map((d) => d.text)]);
    const qv = vecs[0];
    const qConcepts = conceptsOf(query);
    const results = [];
    docs.forEach((d, i) => {
      const lexical = cosine(qv, vecs[i + 1]);
      const dConcepts = conceptsOf(d.text);
      const shared = [...qConcepts].filter((c) => dConcepts.has(c));
      let concept = 0;
      if (shared.length) concept = shared.some((c) => c !== "pet") ? 0.55 : 0.3;
      const specific = shared.filter((c) => c !== "pet");
      const score = Math.min(1, 0.6 * lexical + concept + (lexical > 0.05 && shared.length ? 0.1 : 0));
      results.push({
        id: d.id,
        title: d.title,
        summary: d.summary,
        score: Math.round(score * 10000) / 10000,
        lexical: Math.round(lexical * 10000) / 10000,
        shared_concepts: shared.sort(),
        specific_concepts: specific.sort(),
        user_text: d.user_text,
        updated_at: d.updated_at,
      });
    });
    results.sort((a, b) => b.score - a.score);
    let top = results.slice(0, Math.max(limit, 5));

    if (useAi && this.ai && top.length) {
      const boosts = await this.aiSimilarity(query, top.slice(0, 3));
      for (const r of top) {
        if (boosts[r.id] != null) {
          r.ai_similarity = boosts[r.id];
          r.score = Math.round(Math.min(1, 0.7 * r.score + 0.3 * boosts[r.id]) * 10000) / 10000;
        }
      }
      top.sort((a, b) => b.score - a.score);
    }

    for (const r of top) {
      r.confidence = r.score >= this.STRONG ? "strong" : r.score >= this.UNCERTAIN ? "uncertain" : "weak";
    }
    return top.filter((r) => r.confidence !== "weak").slice(0, limit);
  }

  async aiSimilarity(query, candidates) {
    try {
      if (!this.ai || !(await this.ai.isOnline())) return {};
      const listing = candidates
        .map((c, i) => `${i + 1}. ${c.title} — ${c.summary || c.user_text.slice(0, 200)}`)
        .join("\n");
      const prompt =
        "Rate how related each past conversation is to the current message, from 0.0 (unrelated) to 1.0 (same topic). " +
        "Conversations about the same general subject (e.g. two different dog breeds) are related.\n" +
        `Current message: ${query}\n\nPast conversations:\n${listing}\n\n` +
        "Reply ONLY with a JSON array of numbers, one per conversation, e.g. [0.8, 0.1].";
      const txt = await Promise.race([
        this.ai.generate(prompt),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 25000)),
      ]);
      const m = String(txt || "").match(/\[[^\]]*\]/);
      if (!m) return {};
      const arr = JSON.parse(m[0]);
      const out = {};
      candidates.forEach((c, i) => {
        const v = Number(arr[i]);
        if (Number.isFinite(v)) out[c.id] = Math.max(0, Math.min(1, v));
      });
      return out;
    } catch {
      return {};
    }
  }

  suggestionFor(query, matches) {
    if (!matches.length) return null;
    const top = matches[0];
    if (top.confidence !== "strong") return null;
    const qBreeds = breedsIn(query);
    if (qBreeds.length) {
      for (const m of matches) {
        const past = breedsIn(`${m.user_text} ${m.title} ${m.summary}`);
        const other = past.filter((b) => !qBreeds.includes(b));
        if (other.length) {
          const a = pretty(other[0]);
          const b = pretty(qBreeds[0]);
          return {
            text: "Would you like me to compare the two breeds?",
            prompt: `Please compare the ${a} and the ${b} for me.`,
            compare: [a, b],
            conversation_id: m.id,
            kind: "compare_breeds",
          };
        }
      }
    }
    const shared = top.specific_concepts?.length ? top.specific_concepts : top.shared_concepts;
    if (shared?.length) {
      const label = shared[0];
      return {
        text: `Would you like me to bring in what we discussed before about ${label !== "dog" ? label : "dogs"}?`,
        prompt: "Remind me what we discussed before about this, and connect it to what I'm asking now.",
        conversation_id: top.id,
        kind: "recall",
      };
    }
    return {
      text: `Would you like me to pull up our earlier chat “${top.title}”?`,
      prompt: "Remind me what we discussed in that earlier conversation.",
      conversation_id: top.id,
      kind: "recall",
    };
  }

  contextFor(matches, maxChars = 1500) {
    const parts = [];
    for (const m of matches) {
      if (m.confidence !== "strong") continue;
      const conv = this.memory.getConversation(m.id);
      if (!conv) continue;
      const body = m.summary || (conv.messages || []).slice(-6).map((x) => `${x.role}: ${x.content}`).join(" / ");
      parts.push(`- Earlier conversation “${m.title}”: ${String(body).slice(0, 600)}`);
    }
    return parts.join("\n").slice(0, maxChars);
  }
}
