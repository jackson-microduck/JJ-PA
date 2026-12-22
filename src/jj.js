/** JJ — the main assistant. Answers immediately and delegates to Finder and Fixie in the background. */

import { SYSTEM_PROMPT } from "./config.js";
import { cleanTranscript } from "./transcript.js";
import { route3dRequest, delegate3dWork } from "./sidebots.js";
import { NO_VISION_REPLY } from "./vision.js";
import { nowIso } from "./ids.js";
import { conversationTopicText, isCompletelyOffTopic, offTopicLimitMs } from "./topic.js";
import { builtinReply } from "./ai/builtin.js";
import { parseComputerCommands, splitMixedComputerRequest, canRunInParallel, SIMPLE_CONFIRM_ACTIONS, describeAction, NOT_CONNECTED_REPLY, PHONE_NOT_CONNECTED_REPLY } from "./helper.js";
import { GUARD_REPLIES, isOutputAction, describeMacAction } from "./mac-commands.js";

export const REPEAT_OPEN_MS = 60000;
export const CHROME_OPEN_QUESTION = "New tab in your existing Chrome, or pull it out into a new Chrome window?";

/** Interpret the answer to the Chrome new-tab vs new-window question. Returns "tab", "window" or null. */
export function chromeOpenChoice(message) {
  const s = String(message || "").toLowerCase().replace(/^(?:(?:uh|um|like)\s+)?(?:jj|jarvis)[,\s]+/, "").replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s || s.split(" ").length > 8) return null;
  if (/\b(?:new|separate|another|different)\s+(?:chrome\s+)?window\b|\bbring (?:it )?out\b|\bpull (?:it )?out\b|\bseparate\b|\bpop (?:it )?out\b|^(?:a )?new(?: one)?$/.test(s)) return "window";
  if (/\bnew tab\b|\bexisting\b|\bkeep it\b|\bsame window\b|\btab\b|\bkeep\b|\bcurrent\b|\badd it\b/.test(s)) return "tab";
  return null;
}

const EXPLICIT_MODE_RE = /\bnew\s+(?:tab|window)\b/i;
const CHROME_WORD_RE = /\b(?:google|chrome)\b/i;

/** Ask "new tab or new window?" for website opens / Google / Chrome requests that didn't say which. */
export function shouldAskChromeOpen(message, cmds) {
  if (!cmds.length || !cmds.every((c) => c.action === "open_url")) return false;
  if (cmds.some((c) => c.args?.mode)) return false;
  if (EXPLICIT_MODE_RE.test(message)) return false;
  // Ask for Google / Chrome requests, and for chess.com (Todd opens chess in the browser).
  if (CHROME_WORD_RE.test(message) || cmds.some((c) => c.args?.chrome)) return true;
  return cmds.some((c) => /(^|\/\/)(www\.)?chess\.com/i.test(String(c.args?.url || "")));
}

export const YES = /^\s*(?:(?:yes|yeah|yep|yup|sure|ok|okay|please do|do it|go ahead|save it|merge(?: it| them)?|affirmative|certainly|of course)(?:\s*,?\s*(?:please|sir|jj|save it|do it|merge it|merge them))?)\s*[.!]*\s*$/i;
export const NO = /^\s*(?:no|nope|nah|no thanks|no thank you|keep it new|new chat|keep it separate|don't|do not|negative|keep it as a new chat)(?:\s*,?\s*(?:please|sir|jj|thanks))?\s*[.!]*\s*$/i;
const REMEMBER = /\b(?:remember (?:that|this)?|don't forget (?:that)?|note that)\s*[:,]?\s*(.+)/i;


/** Instant local fast-path (<50ms, zero LLM wait) for ultra-common quick asks. */
export function localFastReply(message, now = new Date()) {
  const low = String(message || "").trim().toLowerCase()
    .replace(/^(?:hey |ok |okay )?(?:jj|jarvis)[,:]?\s*/i, "")
    .replace(/^(?:please|can you tell me|tell me)\s+/i, "")
    .replace(/[?!.]+$/, "").trim();
  if (/^(?:who am i|what(?:'s| is) my name|do you know (?:who i am|my name))$/.test(low)) {
    return "You're Todd Carpenter.";
  }
  if (/^(?:what(?:'s| is) the time|what time is it|current time|time right now)$/.test(low)) {
    const t = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", hour12: true }).format(now);
    return `It's ${t} Pacific.`;
  }
  if (/^(?:what(?:'s| is) today(?:'s)? date|what date is it|what day is it(?: today)?|today(?:'s)? date)$/.test(low)) {
    const d = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(now);
    return `Today is ${d}.`;
  }
  return null;
}

function updateHelperContext(hs, step) {
  if (!hs || !step) return;
  if (!hs.context) hs.context = {};
  const c = hs.context;
  const a = step.args || {};
  c.lastAction = step.action;
  if (step.action === "open_app" && a.app) c.lastApp = a.app;
  else if (step.action === "open_url") c.lastApp = "Safari";
  else if ((step.action === "move_window_to_display" || step.action === "slide_window_to_main" || step.action === "tile_window") && a.app) {
    c.lastApp = a.app;
    if (a.display) c.lastDisplay = a.display;
  } else if (step.action === "messages") {
    if (a.op === "draft" && a.to) c.lastDraftTo = a.to;
    if (a.op === "send") c.lastDraftTo = null;
  } else if (step.action === "screen" && a.app) {
    c.lastApp = a.app;
  } else if (step.action === "bambu") {
    c.lastApp = "BambuStudio";
    if (a.file) c.lastBambuFile = a.file;
  } else if (step.action === "bluetooth") {
    c.lastToggle = "bluetooth";
    if (a.device) c.lastBluetoothDevice = a.device;
  } else if (step.action === "wifi") {
    c.lastToggle = "wifi";
  } else if (step.action === "airplay") {
    if (a.device) c.lastAirPlayDevice = a.device;
  } else if (step.action === "appearance" && a.feature === "dark_mode") {
    c.lastToggle = "dark_mode";
  } else if (step.action === "virtual_display") {
    c.lastToggle = "virtual_display";
  }
}

export class JJ {
  constructor(memory, bus, status, queue, finder, fixie, ai, webSearch = null, options = {}) {
    this.memory = memory;
    this.bus = bus;
    this.status = status;
    this.queue = queue;
    this.finder = finder;
    this.fixie = fixie;
    this.ai = ai;
    this.webSearch = webSearch;
    this.offTopicMs = options.offTopicMs;
    this.context = {};
    this.webContext = {};
    this.finderDone = {};
  }

  async newConversation() {
    return this.memory.createConversation();
  }

  async ensure(cid) {
    if (cid) {
      const conv = this.memory.getConversation(cid);
      if (conv) {
        if (conv.merged_into) {
          const tgt = this.memory.getConversation(conv.merged_into);
          if (tgt) return tgt;
        }
        return conv;
      }
    }
    return this.newConversation();
  }

  userTurns(conv) {
    return (conv.messages || []).filter((m) => m.role === "user").length;
  }

  pendingSavePrompt(conv) {
    const sp = conv?.save_prompt;
    return sp && sp.status === "pending" ? sp : null;
  }

  async resolveSave(cid, accept, targetId = null) {
    const conv = this.memory.getConversation(cid);
    if (!conv) return { ok: false, error: "Conversation not found" };
    const sp = this.pendingSavePrompt(conv);
    if (!sp) return { ok: false, error: "No save prompt is pending" };
    const matches = sp.matches || [];
    if (accept) {
      targetId = targetId || (matches[0] && matches[0].id);
      if (!targetId || !matches.some((m) => m.id === targetId)) {
        return { ok: false, error: "Unknown target conversation" };
      }
      const tgt = await this.memory.mergeConversations(cid, targetId);
      if (!tgt) return { ok: false, error: "Could not merge conversations" };
      const title = this.memory.getIndex(targetId)?.title || tgt.title;
      const reply = `Very good. I've saved this conversation into “${title}”.`;
      await this.memory.addMessage(targetId, "assistant", reply, "text", { kind: "save_result" });
      if (this.context[cid]) {
        this.context[targetId] = this.context[cid];
        delete this.context[cid];
      }
      this.queue.submit("fixie", "organise", () => this.fixie.organise(targetId));
      this.bus.publish("conversations_changed", {});
      return { ok: true, accepted: true, conversation_id: targetId, reply, title };
    }
    await this.memory.updateConversation(cid, (c) => {
      c.save_prompt = { ...sp, status: "declined" };
    });
    const reply = "Understood. I'll keep this as a new conversation.";
    await this.memory.addMessage(cid, "assistant", reply, "text", { kind: "save_result" });
    this.queue.submit("fixie", "organise", () => this.fixie.organise(cid));
    this.bus.publish("conversations_changed", {});
    return { ok: true, accepted: false, conversation_id: cid, reply };
  }

  async vision(prompt, imageBase64, cid = null, source = "text", visionBackend = null) {
    const conv = await this.ensure(cid);
    cid = conv.id;
    const cleanPrompt = cleanTranscript(prompt || "") || "What do you see?";
    const res = visionBackend
      ? await visionBackend.describe(cleanPrompt, imageBase64, { voice: source === "voice" })
      : { ok: false, vision_available: false, model: null, reply: NO_VISION_REPLY };
    const reply = res.reply || "I couldn't analyse that image.";
    await this.memory.addMessage(cid, "user", `[Camera] ${cleanPrompt}`, source);
    await this.memory.addMessage(cid, "assistant", reply, source, { kind: "vision" });
    this.queue.submit("fixie", "organise", () => this.fixie.organise(cid));
    this.bus.publish("conversations_changed", {});
    return { conversation_id: cid, ...res, reply };
  }

  /** Discard a conversation only if it holds nothing but false-wake junk (no real user turns). */
  async discardIfJunk(cid) {
    const conv = this.memory.getConversation(cid);
    if (!conv) return { ok: true, discarded: null, reason: "not found" };
    const real = (conv.messages || []).filter((m) => m.role === "user");
    if (real.length) return { ok: true, discarded: null, reason: "has messages" };
    await this.memory.deleteConversation(cid);
    return { ok: true, discarded: cid };
  }

  async *respond(message, cid = null, source = "text", ctx = {}) {
    message = cleanTranscript(String(message || "").trim());
    const conv0 = await this.ensure(cid);
    cid = conv0.id;
    await this.status.begin("jj", "reply");
    try {
      if (!message) {
        yield { type: "error", error: "Empty message" };
        return;
      }

      const pending = this.pendingSavePrompt(conv0);
      if (pending && (YES.test(message) || NO.test(message))) {
        await this.memory.addMessage(cid, "user", message, source);
        const res = await this.resolveSave(cid, YES.test(message));
        yield { type: "start", conversation_id: res.conversation_id || cid };
        yield { type: "token", text: res.reply || "" };
        yield {
          type: "done",
          conversation_id: res.conversation_id || cid,
          reply: res.reply || "",
          save_resolved: res,
        };
        return;
      }

      const routed = await this.routeTopic(cid, message);
      cid = routed.cid;
      const convRouted = this.memory.getConversation(cid) || conv0;
      const firstTurn = this.userTurns(convRouted) === 0;
      await this.memory.addMessage(cid, "user", message, source);
      yield { type: "start", conversation_id: cid, split: routed.split || false, returned: routed.returned || false };

      const remembered = REMEMBER.exec(message);
      if (remembered && remembered[1].trim().length > 2) {
        await this.memory.addNote(remembered[1].trim().replace(/\.$/, ""), cid);
      }

      // Instant local fast-path (<50ms, zero LLM wait) for time, date, and owner identity.
      const quickReply = localFastReply(message);
      if (quickReply) {
        await this.memory.addMessage(cid, "assistant", quickReply, source, { offline: false });
        this.bus.publish("conversations_changed", {});
        yield { type: "token", text: quickReply };
        yield { type: "done", conversation_id: cid, reply: quickReply, offline: false, sources: [], fast_path: true };
        return;
      }

      // 3D / Tinkercad / replica / STL work is delegated to the hidden 3D side bots.
      if (!this.designByConv) this.designByConv = new Map();
      const prevDesign = this.designByConv.get(cid) || null;
      const job3d = route3dRequest(message, prevDesign);
      if (job3d) {
        const built = delegate3dWork(job3d);
        if (job3d.type === "parametric" && built.cadRes) this.designByConv.set(cid, built.cadRes.spec);
        const reply = built.reply;
        await this.memory.addMessage(cid, "assistant", reply, source, { offline: false });
        this.bus.publish("conversations_changed", {});
        yield { type: "token", text: reply };
        const extra = job3d.type === "replica"
          ? { replica: { shape: built.replica.shape, bot: built.replica.bot, check: built.replica.check, bodyUrl: built.replica.bodyUrl, eyesUrl: built.replica.eyesUrl, threeMfUrl: built.replica.threeMfUrl }, sidebots: built.assigned }
          : { tinkercad: { spec: built.cadRes.spec, measure: built.cadRes.measure, fullMeasure: built.cadRes.fullMeasure, maxErrorMm: built.cadRes.maxErrorMm, stlUrl: built.cadRes.stlUrl, triangles: built.cadRes.triangles, stlCheck: built.cadRes.stlCheck }, sidebots: built.assigned };
        yield { type: "done", conversation_id: cid, reply, offline: false, sources: [], ...extra };
        return;
      }

      // Computer control via the JJ-PA Helper connected to this browser session (supports multi-step chains + multi-turn context).
      const hctx = ctx.helperSession?.context || null;
      let compCmds = parseComputerCommands(message, hctx);
      let mixedRest = null;
      if (!compCmds.length) {
        const mixed = splitMixedComputerRequest(message, hctx);
        if (mixed) { compCmds = mixed.commands; mixedRest = mixed.rest; }
      }
      const hsPending = ctx.helperSession;
      const pendingChrome = hsPending?.context?.pendingChromeOpen || null;
      if (pendingChrome && !compCmds.some((c) => c.action === "guarded")) {
        const choice = chromeOpenChoice(message);
        if (choice) {
          hsPending.context.pendingChromeOpen = null;
          const res = await this.runComputerSteps(ctx, [{ action: "open_url", args: { url: pendingChrome.url, mode: choice, browser: "chrome" } }]);
          const reply = res.reply;
          await this.memory.addMessage(cid, "assistant", reply, source, { offline: false });
          this.bus.publish("conversations_changed", {});
          yield { type: "token", text: reply };
          yield { type: "done", conversation_id: cid, reply, offline: false, sources: [], computer_control: res.control, helper_prompt: res.helperPrompt };
          return;
        }
        // Any other request cancels the pending question and is handled normally.
        if (hsPending.context) hsPending.context.pendingChromeOpen = null;
      }
      if (compCmds.length) {
        const hs = ctx.helperSession;
        const bridge = this.helperBridge;
        const connected = Boolean(bridge && hs && bridge.isConnected(hs));
        const askChrome = connected && shouldAskChromeOpen(message, compCmds);
        let computerPromise;
        if (askChrome) {
          if (!hs.context) hs.context = {};
          const u = compCmds.find((c) => c.action === "open_url");
          hs.context.pendingChromeOpen = { url: u.args.url, label: u.args.url };
          computerPromise = Promise.resolve({
            reply: CHROME_OPEN_QUESTION,
            helperPrompt: false,
            control: { action: "open_url", steps: compCmds.length, connected, awaiting_chrome_choice: true },
          });
        } else {
          computerPromise = this.runComputerSteps(ctx, compCmds);
        }
        if (!mixedRest) {
          const res = await computerPromise;
          const reply = res.reply;
          await this.memory.addMessage(cid, "assistant", reply, source, { offline: false });
          this.bus.publish("conversations_changed", {});
          yield { type: "token", text: reply };
          yield { type: "done", conversation_id: cid, reply, offline: false, sources: [], computer_control: res.control, helper_prompt: res.helperPrompt };
          return;
        }
        // Mixed request: the computer action runs immediately while Finder / Fixie / the AI handle the other task in parallel.
        this.pendingComputer = { cid, promise: computerPromise };
        message = mixedRest;
      }

      this.queue.submit("finder", "search", () => this.finderJob(cid, message, firstTurn));

      // Cap web lookup so a slow search never delays the first reply token.
      const sources = await Promise.race([
        this.lookupWeb(cid, message),
        new Promise((resolve) => setTimeout(() => resolve([]), 1100)),
      ]);

      const conv = this.memory.getConversation(cid) || conv0;
      let prompt = this.systemPrompt(cid);
      const hsNow = ctx.helperSession;
      if (this.helperBridge && hsNow && this.helperBridge.isConnected(hsNow)) {
        prompt += `\n\nThe JJ-PA Helper is connected, so you HAVE live computer control on the user's ${hsNow.os === "win" ? "Windows PC" : "Mac"} (open apps and websites, volume, screenshots, clipboard, list open apps, lock screen). Never say you can't control their computer. If they ask for a computer action, tell them to just say it, like "open Safari". Mac controls include the hidden virtual display, moving and sliding windows between displays, AirPlay, Bluetooth, Control Nearby Devices, iPhone Mirroring, Apple Messages (draft messages, and click send ONLY when Todd explicitly asks to send/click send), multi-step chained commands, Wi-Fi (status, on/off, scan networks, connect, IP info), AirPlay video and audio, dark mode, brightness, Focus, Settings panes, battery, keep awake, Shortcuts, media, and system info. When opening apps or content for background work or to cast to a TV, prefer the hidden virtual display so the main laptop screen (for example while Todd watches YouTube) stays uninterrupted, and slide finished windows over to the main display when done. iPhone Mirroring can be opened on the virtual display to keep it out of the way. Safety: never delete or remove files, folders or apps, never download files, never send messages or emails, and never leave the JJ browser tab unless Todd explicitly asks.`;
      } else {
        prompt += "\n\nComputer control works through the free JJ-PA Helper, which is not connected right now. If the user asks you to control their computer, say they can connect it by clicking Download Helper at the top and opening it once.";
      }
      if (source === "voice") {
        prompt += "\n\nThis is a live voice call. Reply in one or two short sentences unless the user asks for more detail.";
      }
      const messages = [{ role: "system", content: prompt }];
      for (const m of (conv.messages || []).slice(-12)) {
        if ((m.role === "user" || m.role === "assistant") && m.kind !== "notice") {
          messages.push({ role: m.role, content: m.content });
        }
      }

      const st = await this.ai.status();
      let reply = "";
      let control = null;
      let helperPrompt = false;
      let offline = !st.online;
      let error = null;

      if (!offline) {
        try {
          for await (const piece of this.ai.chatStream(messages)) {
            reply += piece;
            yield { type: "token", text: piece };
          }
        } catch (exc) {
          error = String(exc.message || exc);
          offline = true;
        }
      }
      if (offline || !reply.trim()) {
        // Never show "AI unavailable": answer with JJ's built-in responder instead.
        try {
          reply = await builtinReply(messages, { notes: this.memory.getNotes() });
        } catch {
          reply = this.offlineReply(st, error);
        }
        offline = false;
        yield { type: "token", text: reply };
      }

      if (this.pendingComputer && this.pendingComputer.cid === cid) {
        const pc = this.pendingComputer;
        this.pendingComputer = null;
        const cres = await pc.promise;
        control = cres.control;
        helperPrompt = cres.helperPrompt;
        reply = (cres.reply + " " + String(reply || "").trim()).trim();
      }
      await this.memory.addMessage(cid, "assistant", reply, source, { offline, sources });
      this.queue.submit("fixie", "organise", () => this.fixie.organise(cid));
      this.bus.publish("conversations_changed", {});
      yield {
        type: "done",
        conversation_id: cid,
        reply,
        offline,
        model: st.model,
        ai: st,
        sources,
        ...(control ? { computer_control: control, helper_prompt: helperPrompt } : {}),
      };
    } finally {
      await this.status.end("jj", "reply");
    }
  }

  /** Execute computer-control steps: independent steps in parallel, simple confirmations answered "Yes.". */
  async runComputerSteps(ctx, compCmds) {
    const hs = ctx.helperSession;
    const bridge = this.helperBridge;
    const connected = Boolean(bridge && hs && bridge.isConnected(hs));
    const guardedStep = compCmds.find((c) => c.action === "guarded");
    let reply;
    let helperPrompt = false;
    const control = { action: (guardedStep || compCmds[0]).action, steps: compCmds.length, connected };
    if (guardedStep) {
      reply = GUARD_REPLIES[guardedStep.args.kind] || GUARD_REPLIES.delete;
      control.blocked = guardedStep.args.kind;
      return { reply, control, helperPrompt };
    }
    if (!connected) {
      reply = ctx.device === "phone" ? PHONE_NOT_CONNECTED_REPLY : NOT_CONNECTED_REPLY;
      helperPrompt = ctx.device !== "phone";
      return { reply, control, helperPrompt };
    }
    const dev = hs.os === "win" ? "Windows PC" : "Mac";
    if (!hs.context) hs.context = {};
    if (!(hs.context.recentOpens instanceof Map)) hs.context.recentOpens = new Map();
    const recent = hs.context.recentOpens;
    const runStep = async (step) => {
      if (step.action === "fullscreen_app" && !step.args.app && hs.context.lastApp) {
        step = { action: step.action, args: { ...step.args, app: hs.context.lastApp } };
      }
      if (step.action === "open_app") {
        const key = String(step.args.app || "").toLowerCase();
        const prev = recent.get(key);
        if (prev && Date.now() - prev < REPEAT_OPEN_MS) {
          // Same app asked again within 60s (maybe still loading): never launch a second copy; just bring it forward.
          return { step, ok: true, deduped: true };
        }
        recent.set(key, Date.now());
        const result = await bridge.dispatch(hs, step, 10000);
        if (!result.ok) recent.delete(key);
        return { step, ...result };
      }
      if (step.action === "close_app") recent.delete(String(step.args.app || "").toLowerCase());
      const result = await bridge.dispatch(hs, step, 10000);
      return { step, ...result };
    };
    let results;
    if (canRunInParallel(compCmds)) {
      control.parallel = true;
      results = await Promise.all(compCmds.map(runStep));
    } else {
      results = [];
      for (const step of compCmds) {
        const r = await runStep(step);
        results.push(r);
        if (!r.ok) break;
      }
    }
    const replies = [];
    let allOk = true;
    let allSimple = true;
    for (const r of results) {
      const step = r.step;
      if (r.ok) {
        updateHelperContext(hs, step);
        if (step.action === "open_url" && step.args.mode) hs.context.lastApp = "Google Chrome";
        if (r.deduped) { replies.push("Opening " + step.args.app + " faster."); allSimple = false; continue; }
        if (SIMPLE_CONFIRM_ACTIONS.has(step.action)) { replies.push("Yes."); continue; }
        allSimple = false;
        let stepReply = describeAction(step, hs.os);
        if (isOutputAction(step.action) || step.action === "screen" || step.action === "bambu") stepReply = r.output ? String(r.output).trim() : (isOutputAction(step.action) ? describeMacAction(step) : describeAction(step, hs.os));
        else if (step.action === "list_apps") stepReply = r.output ? "Open apps on your " + dev + ": " + r.output + "." : "I couldn't see any open apps on your " + dev + ".";
        if (!(compCmds.length > 1 && step.action === "virtual_display" && /already running/i.test(stepReply))) replies.push(stepReply);
      } else {
        allOk = false;
        allSimple = false;
        replies.push(r.error === "timeout"
          ? "Your computer didn't respond in time. Make sure the JJ-PA Helper window is still open, then try again."
          : "I couldn't do that on your " + dev + (r.error ? ": " + r.error : "."));
      }
    }
    if (allOk && allSimple && replies.length) reply = "Yes.";
    else reply = [...new Set(replies)].join(" ");
    control.ok = allOk;
    return { reply, control, helperPrompt };
  }

  systemPrompt(cid) {
    const parts = [SYSTEM_PROMPT];
    const notes = this.memory.getNotes();
    if (notes.length) {
      parts.push(`Things the user asked you to remember:\n${notes.slice(-20).map((n) => `- ${n.text}`).join("\n")}`);
    }
    const ctx = this.context[cid];
    if (ctx) parts.push(`Relevant context from earlier conversations found by Finder:\n${ctx}`);
    const web = this.webContext[cid];
    if (web) parts.push(web);
    return parts.join("\n\n");
  }

  async lookupWeb(cid, message) {
    if (!this.webSearch) return [];
    const forced = this.webSearch.parseSearchCommand
      ? this.webSearch.parseSearchCommand(message)
      : null;
    const needed = forced || (this.webSearch.needsSearch && this.webSearch.needsSearch(message));
    if (!needed) {
      delete this.webContext[cid];
      return [];
    }
    await this.status.begin("finder", "web-search");
    try {
      const found = await this.webSearch.search(forced || message);
      const results = found?.results || [];
      const ctx = this.webSearch.formatSearchContext
        ? this.webSearch.formatSearchContext(found?.query || forced || message, results)
        : "";
      if (ctx) this.webContext[cid] = ctx;
      else delete this.webContext[cid];
      return results;
    } catch {
      delete this.webContext[cid];
      return [];
    } finally {
      await this.status.end("finder", "web-search");
    }
  }

  offlineReply(st, error) {
    let base = st?.message || "No AI backend is available.";
    if (error && st?.online) base = `I'm sorry, the AI backend returned an error: ${error}.`;
    return `[AI unavailable] ${base} Your message has still been saved, and Finder and Fixie are organising it.`;
  }

  async routeTopic(cid, message) {
    const conv = this.memory.getConversation(cid);
    if (!conv) return { cid, split: false, returned: false };
    const originId = conv.split_from || conv.linked_from || null;
    if (originId) {
      const origin = this.memory.getConversation(originId);
      if (origin && !origin.merged_into && !isCompletelyOffTopic(message, conversationTopicText(origin))) {
        await this.memory.updateConversation(cid, (c) => {
          c.off_topic_since = null;
          c.off_topic_index = null;
        });
        return { cid: originId, split: false, returned: true };
      }
    }
    if (this.userTurns(conv) < 1) return { cid, split: false, returned: false };
    const anchor = Number.isInteger(conv.off_topic_index)
      ? { messages: (conv.messages || []).slice(0, conv.off_topic_index) }
      : conv;
    const topic = conversationTopicText(anchor);
    if (!isCompletelyOffTopic(message, topic)) {
      if (conv.off_topic_since) {
        await this.memory.updateConversation(cid, (c) => {
          c.off_topic_since = null;
          c.off_topic_index = null;
        });
      }
      return { cid, split: false, returned: false };
    }
    if (!conv.off_topic_since) {
      await this.memory.updateConversation(cid, (c) => {
        c.off_topic_since = nowIso();
        c.off_topic_index = (c.messages || []).length;
      });
      return { cid, split: false, returned: false };
    }
    const elapsed = Date.now() - Date.parse(conv.off_topic_since);
    if (!(elapsed > offTopicLimitMs(this.offTopicMs))) {
      return { cid, split: false, returned: false };
    }
    await this.status.begin("fixie", "topic-split");
    try {
      const split = await this.memory.splitConversation(cid, conv.off_topic_index);
      if (!split) return { cid, split: false, returned: false };
      this.queue.submit("fixie", "organise", () => this.fixie.organise(cid));
      this.queue.submit("fixie", "organise", () => this.fixie.organise(split.id));
      this.bus.publish("conversations_changed", {});
      return { cid: split.id, split: true, returned: false };
    } finally {
      await this.status.end("fixie", "topic-split");
    }
  }

  async finderJob(cid, query, firstTurn) {
    try {
      const matches = await this.finder.search(query, cid, 5, false);
      const ctx = this.finder.contextFor(matches);
      if (ctx) this.context[cid] = ctx;
      const payload = {
        conversation_id: cid,
        matches: matches.map((m) => ({
          id: m.id,
          title: m.title,
          summary: m.summary,
          score: m.score,
          confidence: m.confidence,
        })),
        first_turn: firstTurn,
      };
      if (firstTurn && matches.length) {
        const strong = matches.filter((m) => m.confidence === "strong");
        const chosen = strong.length ? strong : matches;
        const uncertain = !strong.length;
        const opts = chosen.slice(0, 3).map((m) => ({
          id: m.id,
          title: m.title,
          summary: m.summary,
          confidence: m.confidence,
          updated_at: m.updated_at,
        }));
        let q;
        if (opts.length === 1) {
          q = uncertain
            ? `This might be related to your earlier conversation “${opts[0].title}”. Would you like me to save it there?`
            : `This seems related to your earlier conversation “${opts[0].title}”. Would you like me to save it there?`;
        } else {
          q = "This seems related to some earlier conversations. Would you like me to save it to one of them?";
        }
        const sp = { status: "pending", question: q, matches: opts, uncertain };
        await this.memory.updateConversation(cid, (c) => {
          c.save_prompt = sp;
        });
        payload.save_prompt = sp;
      }
      this.bus.publish("finder_result", payload);
      this.bus.publish("conversations_changed", {});
    } finally {
      if (this.finderDone[cid]) this.finderDone[cid]();
    }
  }
}
