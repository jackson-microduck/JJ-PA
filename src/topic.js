/** Topic checks used by Fixie's off-topic split and auto-return. */

import { conceptsOf, tokenize } from "./finder.js";

export const OFF_TOPIC_MS = 3 * 60 * 1000;

export function conversationTopicText(conv) {
  return (conv?.messages || [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.kind !== "notice")
    .map((m) => m.content || "")
    .join(" ");
}

export function isCompletelyOffTopic(message, topicText) {
  const msg = String(message || "").trim();
  const topic = String(topicText || "").trim();
  if (!msg || !topic) return false;
  const msgConcepts = conceptsOf(msg);
  const topicConcepts = conceptsOf(topic);
  const shared = [...msgConcepts].filter((c) => topicConcepts.has(c) && c !== "pet");
  if (shared.length) return false;
  const msgTokens = tokenize(msg);
  const topicTokens = new Set(tokenize(topic));
  const overlap = msgTokens.filter((t) => topicTokens.has(t)).length;
  if (overlap >= 2) return false;
  if (overlap >= 1 && msgTokens.length <= 4) return false;
  if (msgTokens.length < 3 && msgConcepts.size === 0) return false;
  return msgConcepts.size > 0 || msgTokens.length >= 3;
}

export function offTopicLimitMs(override) {
  if (Number.isFinite(override) && override >= 0) return override;
  const fromEnv = Number(process.env.JJ_OFF_TOPIC_MS);
  if (Number.isFinite(fromEnv) && fromEnv >= 0) return fromEnv;
  return OFF_TOPIC_MS;
}
