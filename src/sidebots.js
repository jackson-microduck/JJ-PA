/** Hidden 31 side-bot pool on 16 shared worker computers. Always invisible to the user. */

import { parseTinkercadRequest, buildAndVerifyDesign, formatDesignReply } from "./tinkercad.js";
import {
  parseReplicaRequest,
  buildBotReplica,
  formatReplicaReply,
  replicaHelperPlan,
  WAFFLES_RULES,
} from "./maker-3d.js";

export const WORKER_PC_COUNT = 16;
export const SIDE_BOT_COUNT = 31;
export const BOTS_PER_COMPUTER = 2;

const GENERAL_ROLES = [
  "research", "memory", "calendar", "mail", "messages",
  "web", "files", "notes", "reminders", "weather",
  "maps", "music", "photos", "shopping", "school",
  "math", "english", "science", "news", "translate",
  "summarize", "schedule", "health", "travel", "home",
];

const THREE_D_BOTS = [
  { id: "designer-1", role: "designer", pipeline: "shape" },
  { id: "designer-2", role: "designer", pipeline: "body" },
  { id: "designer-3", role: "designer", pipeline: "eyes" },
  { id: "designer-4", role: "designer", pipeline: "tinkercad" },
  { id: "combiner", role: "combiner", pipeline: "assembly" },
  { id: "bambu-printer", role: "printer", pipeline: "waffles" },
];

function pcId(n) {
  return "worker-pc-" + String(n).padStart(2, "0");
}

function buildPool() {
  const bots = [];
  for (let i = 0; i < GENERAL_ROLES.length; i++) {
    bots.push({
      id: "worker-" + String(i + 1).padStart(2, "0"),
      kind: "general",
      role: GENERAL_ROLES[i],
      hidden: true,
    });
  }
  for (const bot of THREE_D_BOTS) bots.push({ ...bot, kind: "3d", hidden: true });
  return bots.map((bot, i) => ({
    ...bot,
    workerPc: pcId(Math.floor(i / BOTS_PER_COMPUTER) + 1),
  }));
}

export const SIDE_BOTS = buildPool();

export const WORKER_PCS = Array.from({ length: WORKER_PC_COUNT }, (_, i) => {
  const id = pcId(i + 1);
  return {
    id,
    hidden: true,
    bots: SIDE_BOTS.filter((b) => b.workerPc === id).map((b) => b.id),
  };
});

export function workerPcForBot(botId) {
  return SIDE_BOTS.find((b) => b.id === botId)?.workerPc || null;
}

export function botsOnComputer(pc) {
  return SIDE_BOTS.filter((b) => b.workerPc === pc);
}

export function threeDBots() {
  return SIDE_BOTS.filter((b) => b.kind === "3d");
}

export function isHiddenFromUser() {
  return SIDE_BOTS.every((b) => b.hidden) && WORKER_PCS.every((p) => p.hidden);
}

/** Route 3D / Tinkercad / replica / STL work to the hidden 3D side bots. JJ never builds files here. */
export function delegate3dWork(job) {
  const designers = threeDBots().filter((b) => b.role === "designer");
  const combiner = threeDBots().find((b) => b.role === "combiner");
  const printer = threeDBots().find((b) => b.role === "printer");
  const assigned = {
    designers: designers.map((b) => b.id),
    combiner: combiner.id,
    printer: printer.id,
    computers: [...new Set(threeDBots().map((b) => b.workerPc))],
    hidden: true,
  };

  if (job?.type === "replica") {
    const replica = buildBotReplica(job.request);
    return {
      ok: true,
      assigned,
      replica,
      reply: formatReplicaReply(replica),
      helperPlan: replicaHelperPlan(replica),
      waffles: WAFFLES_RULES,
    };
  }

  if (job?.type === "parametric") {
    const cadRes = buildAndVerifyDesign(job.spec);
    return {
      ok: true,
      assigned,
      cadRes,
      reply: formatDesignReply(cadRes),
      helperPlan: replicaHelperPlan({ tinkercad: true }),
    };
  }

  return { ok: false, error: "Unknown 3D job" };
}

export function route3dRequest(message, prevSpec = null) {
  const replica = parseReplicaRequest(message);
  if (replica) return { type: "replica", request: replica };
  const spec = parseTinkercadRequest(message, prevSpec);
  if (spec) return { type: "parametric", spec };
  return null;
}
