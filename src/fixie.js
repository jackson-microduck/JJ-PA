/** Fixie — background memory organiser: titles, summaries, keywords, audio metadata. */

import { breedsIn, conceptsOf, pretty, tokenize } from "./finder.js";
import { nowIso } from "./ids.js";

const GENERIC = new Set([
  "ollama", "local", "unavailable", "run", "running", "runn", "reply", "replies", "model", "terminal",
  "install", "pull", "llama", "download", "sir", "certainly", "course", "message", "saved", "still",
  "finder", "fixie", "organis", "organiz", "app", "open", "http", "https", "www", "com", "gemini", "groq",
]);

const FILLER = /^(hey |hi |hello )?jj[,!. ]*/i;

export function contentMessages(conv) {
  return (conv.messages || []).filter((m) => !m.offline);
}

export class Fixie {
  constructor(memory, ai = null) {
    this.memory = memory;
    this.ai = ai;
  }

  static keywordsFallback(text, limit = 12) {
    const counts = new Map();
    for (const w of tokenize(text)) counts.set(w, (counts.get(w) || 0) + 1);
    const kws = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([w]) => w)
      .filter((w) => !/^\d+$/.test(w) && !GENERIC.has(w))
      .slice(0, limit * 2);
    const breeds = breedsIn(text);
    const concepts = [...conceptsOf(text)].sort();
    const out = [];
    for (const k of [...breeds, ...kws, ...concepts]) {
      if (!out.includes(k)) out.push(k);
    }
    return out.slice(0, limit);
  }

  static summaryFallback(conv) {
    const msgs = contentMessages(conv);
    const users = msgs.filter((m) => m.role === "user" && m.content).map((m) => m.content.trim());
    if (!users.length) return "No messages yet.";
    const picked = users.slice(0, 2).concat(users.length > 3 ? [users[users.length - 1]] : users.slice(2, 3));
    let text = picked.map((u) => u.replace(FILLER, "")).join(" ");
    text = text.replace(/\s+/g, " ").trim();
    if (text.length > 320) text = `${text.slice(0, 317).replace(/\s+\S*$/, "")}...`;
    return `The user discussed: ${text} (${msgs.length} messages).`;
  }

  static titleFallback(conv) {
    const users = contentMessages(conv).filter((m) => m.role === "user").map((m) => m.content).join(" ");
    const breeds = breedsIn(users);
    if (breeds.length >= 2) return `Choosing Between ${pretty(breeds[0])} and ${pretty(breeds[1])}`;
    if (breeds.length === 1) {
      const low = users.toLowerCase();
      const verb = /\b(get|getting|buy|choose|choosing|adopt|want)\b/.test(low) ? "Choosing" : "Talking About";
      const article = verb === "Choosing" ? "a " : "";
      return `${verb} ${article}${pretty(breeds[0])}`;
    }
    const concepts = conceptsOf(users);
    let kws = Fixie.keywordsFallback(users, 6).filter((w) => !concepts.has(w) || concepts.size === 0);
    if (!kws.length) kws = Fixie.keywordsFallback(users, 4);
    if (!kws.length) {
      const first = (conv.messages || []).find((m) => m.role === "user")?.content || "";
      return first.slice(0, 40).trim() || "New conversation";
    }
    return `About ${kws.slice(0, 3).map(pretty).join(", ")}`;
  }

  async aiOrganise(conv) {
    if (!this.ai) return null;
    try {
      if (!(await this.ai.isOnline())) return null;
      const transcript = (conv.messages || [])
        .slice(-30)
        .map((m) => `${m.role === "user" ? "User" : "JJ"}: ${m.content || ""}`)
        .join("\n")
        .slice(0, 6000);
      const prompt =
        "Organise this conversation for search. Reply ONLY with JSON of the form " +
        '{"title": "short descriptive Title Case title", "summary": "1-3 sentence summary", ' +
        '"keywords": ["keyword", "..."]}.\n' +
        "Example title: Choosing Between Cockapoo and Micro Bernedoodle\n\n" +
        `Conversation:\n${transcript}`;
      const txt = await this.ai.generate(prompt);
      const m = String(txt || "").match(/\{[\s\S]*\}/);
      if (!m) return null;
      const data = JSON.parse(m[0]);
      const title = String(data.title || "").trim().replace(/^"|"$/g, "");
      const summary = String(data.summary || "").trim();
      const kws = (data.keywords || []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
      if (!title || !summary) return null;
      for (const b of breedsIn(transcript)) if (!kws.includes(b)) kws.unshift(b);
      for (const c of [...conceptsOf(transcript)].sort()) if (!kws.includes(c)) kws.push(c);
      return {
        title: title.slice(0, 90),
        summary: summary.slice(0, 600),
        keywords: kws.slice(0, 15),
        generated_by: this.ai.name || "ai",
      };
    } catch {
      return null;
    }
  }

  async organise(cid) {
    const conv = this.memory.getConversation(cid);
    if (!conv || !(conv.messages || []).length) return null;
    let data = await this.aiOrganise(conv);
    if (!data) {
      data = {
        title: Fixie.titleFallback(conv),
        summary: Fixie.summaryFallback(conv),
        keywords: Fixie.keywordsFallback(contentMessages(conv).map((m) => m.content || "").join(" ")),
        generated_by: "extractive",
      };
    }
    const alltext = contentMessages(conv).map((m) => m.content || "").join(" ");
    Object.assign(data, {
      conversation_id: cid,
      concepts: [...conceptsOf(alltext)].sort(),
      updated_at: nowIso(),
      message_count: conv.messages.length,
    });
    await this.memory.saveIndex(cid, data);
    await this.memory.updateConversation(cid, (c) => {
      c.title = data.title;
    });
    return data;
  }

  async processAudio(aid) {
    const meta = this.memory.getAudioMeta(aid);
    if (!meta) return null;
    if (!meta.transcript) meta.transcript_source = meta.transcript_source || "unavailable";
    meta.processed_by_fixie_at = nowIso();
    await this.memory.saveAudioMeta(meta);
    if (meta.conversation_id) await this.organise(meta.conversation_id);
    return meta;
  }

  transcriptionStatus() {
    return {
      whisper_installed: false,
      backend: "browser",
      note: "JJ uses the browser's live transcript for voice sessions. Original audio can be deleted while transcripts and summaries are kept.",
    };
  }
}
