/** Express application factory for JJ-PA. */

import path from "node:path";
import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import multer from "multer";
import {
  APP_NAME,
  APP_VERSION,
  MEMORY_DIR,
  PUBLIC_DIR,
  allowedEmail,
  googleConfigured,
  isProduction,
  sessionSecret,
} from "./config.js";
import { EventBus, StatusTracker, TaskQueue } from "./bus.js";
import { Memory } from "./memory.js";
import { LocalStore } from "./storage/local.js";
import { PostgresStore } from "./storage/postgres.js";
import { Finder } from "./finder.js";
import { Fixie } from "./fixie.js";
import { JJ } from "./jj.js";
import { getStoredStl } from "./tinkercad.js";
import { createProvider } from "./ai/provider.js";
import { authStatus, driveStoreFromSession, mountAuth, requireAllowedUser } from "./auth.js";
import { createWebSearch } from "./websearch.js";
import { createTts, DEFAULT_NEURAL_VOICE, NEURAL_VOICES, VOICE_PRESETS, resolvePreset } from "./tts.js";
import { createVision } from "./vision.js";
import { HelperBridge, buildHelperScript } from "./helper.js";
import { buildMacAppZip } from "./mac-app.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

export async function createRuntime(options = {}) {
  const memoryRoot = options.memoryRoot || MEMORY_DIR;
  const local = new LocalStore(memoryRoot);
  local.ensureDirs();

  let postgres = options.postgres || null;
  let postgresError = null;
  if (!postgres && (options.databaseUrl || process.env.DATABASE_URL) && !options.skipPostgres) {
    try {
      postgres = await PostgresStore.connect(options.databaseUrl || process.env.DATABASE_URL);
    } catch (err) {
      postgresError = String(err.message || err);
      postgres = null;
    }
  }

  const memory = new Memory({
    root: memoryRoot,
    local,
    durable: postgres,
  });
  if (postgres) memory.setDurable(postgres, "postgres");
  else memory.setDurable(null, "temporary");
  await memory.hydrate();
  await memory.ensureWeeklyAnchor();

  const bus = new EventBus();
  const status = new StatusTracker(bus);
  const queue = new TaskQueue(status, bus, 3);
  await queue.start();
  const ai = options.ai || createProvider(options.fetchImpl || fetch);
  if (typeof ai.setNotesProvider === "function") ai.setNotesProvider(() => memory.getNotes());
  const finder = new Finder(memory, ai);
  const fixie = new Fixie(memory, ai);
  const webSearch = options.webSearch || createWebSearch(options.fetchImpl || fetch);
  const tts = options.tts || createTts(options.ttsOptions || {});
  const jj = new JJ(memory, bus, status, queue, finder, fixie, ai, webSearch, { offTopicMs: options.offTopicMs });

  const helper = new HelperBridge(bus);
  jj.helperBridge = helper;

  const indexed = new Set(Object.keys(memory.allIndexes()));
  for (const conv of memory.allConversations()) {
    if (!indexed.has(conv.id) && (conv.messages || []).length) {
      queue.submit("fixie", "organise", () => fixie.organise(conv.id));
    }
  }
  for (const meta of memory.listAudio()) {
    if (!meta.processed_by_fixie_at) {
      queue.submit("fixie", "process_audio", () => fixie.processAudio(meta.id));
    }
  }

  return {
    helper,
    memory,
    local,
    postgres,
    postgresError,
    bus,
    status,
    queue,
    ai,
    finder,
    fixie,
    webSearch,
    tts,
    jj,
    driveBySession: new Map(),
  };
}

function sessionUserKey(req) {
  return req.sessionID || "anon";
}

async function activateDrive(runtime, req) {
  if (!req.session?.tokens) return runtime.memory;
  try {
    const store = await driveStoreFromSession(req);
    if (!store) return runtime.memory;
    runtime.driveBySession.set(sessionUserKey(req), store);
    runtime.memory.setDurable(store, "drive");
    await runtime.memory.hydrate();
    req.session.driveReady = true;
    return runtime.memory;
  } catch (err) {
    req.session.driveReady = false;
    req.session.driveError = String(err.message || err);
    if (runtime.postgres) runtime.memory.setDurable(runtime.postgres, "postgres");
    else runtime.memory.setDurable(null, "temporary");
    return runtime.memory;
  }
}

function restoreFallback(runtime) {
  if (runtime.postgres) runtime.memory.setDurable(runtime.postgres, "postgres");
  else runtime.memory.setDurable(null, "temporary");
}

export async function createApp(options = {}) {
  const runtime = options.runtime || (await createRuntime(options));
  const tts = runtime.tts || createTts();
  const webSearch = runtime.webSearch || createWebSearch();
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  const PgSession = connectPgSimple(session);
  const sessionConfig = {
    name: "jj.sid",
    secret: options.sessionSecret || sessionSecret(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction(),
      maxAge: 30 * 24 * 3600 * 1000,
    },
  };
  if (runtime.postgres?.pool) {
    sessionConfig.store = new PgSession({
      pool: runtime.postgres.pool,
      tableName: "jj_session",
      createTableIfMissing: true,
    });
  }
  app.use(session(sessionConfig));
  app.use(express.json({ limit: "12mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  mountAuth(app, {
    onDriveReady: async (req, store) => {
      runtime.driveBySession.set(sessionUserKey(req), store);
      runtime.memory.setDurable(store, "drive");
      await runtime.memory.hydrate();
    },
    onDriveLost: () => restoreFallback(runtime),
  });

  app.use(async (req, res, next) => {
    try {
      if (req.session?.tokens && req.session?.driveReady) {
        const store = runtime.driveBySession.get(sessionUserKey(req));
        if (store) runtime.memory.setDurable(store, "drive");
        else await activateDrive(runtime, req);
      } else if (runtime.memory.mode === "drive" && !req.session?.tokens) {
        restoreFallback(runtime);
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  app.use(requireAllowedUser);

  app.get("/api/tinkercad/stl/:id", (req, res) => {
    const item = getStoredStl(req.params.id);
    if (!item) return res.status(404).json({ error: "STL not found" });
    res.setHeader("Content-Type", item.mime || "model/stl; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="' + item.filename + '"');
    res.send(item.stl);
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, app: APP_NAME, version: APP_VERSION });
  });

  app.get("/api/status", async (req, res) => {
    const ai = await runtime.ai.status();
    const auth = authStatus(req);
    res.json({
      app: APP_NAME,
      version: APP_VERSION,
      systems: runtime.status.snapshot(),
      queue_pending: runtime.queue.pending,
      ai,
      ollama: ai,
      voice: {
        platform: "neural",
        macos_say_available: false,
        browser_fallback: true,
        default_neural_voice: DEFAULT_NEURAL_VOICE,
        neural_voices: NEURAL_VOICES,
        presets: Object.values(VOICE_PRESETS),
        default_preset: "jarvis",
        preferred_browser_voices: ["Ryan", "Daniel", "Google UK English Male"],
        note: "Two voices: J.A.R.V.I.S. (default) and Kepler. Switching is silent.",
      },
      transcription: runtime.fixie.transcriptionStatus(),
      memory: runtime.memory.statusPayload(),
      auth,
      google_configured: googleConfigured(),
      postgres_configured: Boolean(runtime.postgres),
      postgres_error: runtime.postgresError,
      weekly: runtime.memory.weeklyStatus(),
      setup: {
        // Drive sync is optional; don't show developer setup text to the user.
        google: null,
        ai: ai.online
          ? null
          : ai.message,
      },
    });
  });

  app.get("/api/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    res.write(`event: status\ndata: ${JSON.stringify({ systems: runtime.status.snapshot() })}\n\n`);
    const weekly = runtime.memory.weeklyStatus();
    if (weekly.due) res.write(`event: weekly\ndata: ${JSON.stringify(weekly)}\n\n`);

    const listener = (ev) => {
      res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`);
    };
    runtime.bus.subscribe(listener);
    const keepalive = setInterval(() => {
      res.write(": keepalive\n\n");
    }, 15000);
    req.on("close", () => {
      clearInterval(keepalive);
      runtime.bus.unsubscribe(listener);
    });
  });

  app.post("/api/conversations", async (_req, res) => {
    const conv = await runtime.jj.newConversation();
    res.json({ conversation: conv });
  });

  app.get("/api/conversations", (_req, res) => {
    res.json({ conversations: runtime.memory.listConversations() });
  });

  app.get("/api/conversations/:cid", (req, res) => {
    let conv = runtime.memory.getConversation(req.params.cid);
    if (!conv) return res.status(404).json({ error: "Conversation not found" });
    if (conv.merged_into) conv = runtime.memory.getConversation(conv.merged_into) || conv;
    res.json({ conversation: conv, index: runtime.memory.getIndex(conv.id) });
  });

  app.delete("/api/conversations/:cid", async (req, res) => {
    const ok = await runtime.memory.deleteConversation(req.params.cid);
    runtime.bus.publish("conversations_changed", {});
    res.json({ ok });
  });

  app.post("/api/conversations/:cid/organize", (req, res) => {
    if (!runtime.memory.getConversation(req.params.cid)) {
      return res.status(404).json({ error: "Conversation not found" });
    }
    const tid = runtime.queue.submit("fixie", "organise", () => runtime.fixie.organise(req.params.cid));
    res.json({ ok: true, task_id: tid });
  });

  app.post("/api/merge", async (req, res) => {
    const tgt = await runtime.memory.mergeConversations(req.body?.source_id, req.body?.target_id);
    if (!tgt) return res.status(400).json({ error: "Could not merge those conversations" });
    runtime.queue.submit("fixie", "organise", () => runtime.fixie.organise(req.body.target_id));
    runtime.bus.publish("conversations_changed", {});
    res.json({ ok: true, conversation: tgt });
  });

  // ---- JJ-PA Computer Control Helper bridge ----
  const helper = runtime.helper || (runtime.helper = new HelperBridge(runtime.bus));
  const helperOrigin = (req) => {
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
    return `${proto}://${req.get("host")}`;
  };
  const ensureSid = (req) => {
    if (!req.session.helperInit) req.session.helperInit = true;
    return req.sessionID;
  };
  const helperCors = (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    next();
  };

  app.post("/api/helper/session", (req, res) => {
    // NOTE: bridge sessions have no "connected" field; always use isConnected().
    const active = helper.activeHelper(req.sessionID);
    const s = helper.isConnected(active) ? active : helper.sessionFor(ensureSid(req));
    req.session.save(() => res.json(helper.view(s)));
  });

  app.get("/api/helper/status", (req, res) => {
    let s = req.query.token ? helper.get(req.query.token) : null;
    // A known-but-disconnected token must not hide another active helper (e.g. the MacBook helper).
    if (!helper.isConnected(s)) {
      const active = helper.activeHelper(req.sessionID);
      if (helper.isConnected(active) || !s) s = active;
    }
    const v = helper.view(s);
    if (req.query.token && !s) return res.status(404).json({ ...v, error: "unknown_token" });
    res.json(v);
  });

  app.get("/api/helper/download", (req, res) => {
    let s = req.query.token ? helper.get(req.query.token) : null;
    if (!s) s = helper.sessionFor(ensureSid(req));
    const osName = String(req.query.os || "").toLowerCase();
    const ua = String(req.headers["user-agent"] || "");
    const target = osName === "win" || osName === "windows" ? "win" : osName === "mac" ? "mac" : /Windows/i.test(ua) ? "win" : "mac";
    const file = buildHelperScript(target, helperOrigin(req), s.token);
    res.setHeader("Content-Type", file.type);
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(file.body);
  });

  app.get("/api/helper/mac-app", (req, res) => {
    let s = req.query.token ? helper.get(req.query.token) : null;
    if (!s) s = helper.sessionFor(ensureSid(req));
    const pack = buildMacAppZip(helperOrigin(req), s.token);
    res.setHeader("Content-Type", pack.type);
    res.setHeader("Content-Disposition", `attachment; filename="${pack.filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(pack.body);
  });

  app.post("/api/helper/register", helperCors, (req, res) => {
    const s = helper.register(req.body?.token, req.body?.os, req.body?.hostname);
    if (!s) return res.status(404).json({ ok: false, error: "unknown_token" });
    const v = helper.view(s);
    delete v.token;
    res.json({ ok: true, ...v });
  });

  app.get("/api/helper/poll", helperCors, async (req, res) => {
    const out = await helper.poll(req.query.token);
    if (!res.writableEnded) res.status(out.status).json(out.body);
  });

  app.post("/api/helper/result", helperCors, (req, res) => {
    const ok = helper.result(req.body?.token, req.body || {});
    if (!ok) return res.status(404).json({ ok: false, error: "unknown_token" });
    res.json({ ok: true });
  });

  app.post("/api/helper/disconnect", (req, res) => {
    const token = req.body?.token || helper.forSession(req.sessionID)?.token;
    const s = token ? helper.get(token) : null;
    // Only the owning browser session may disconnect.
    if (s && s.sid === req.sessionID) helper.disconnect(s.token);
    res.json({ ok: true, connected: false });
  });

  app.post("/api/chat", async (req, res) => {
    const message = String(req.body?.message || "");
    if (!message.trim()) return res.status(400).json({ error: "Message is empty" });
    res.setHeader("Content-Type", "application/x-ndjson");
    res.setHeader("Cache-Control", "no-cache");
    let aborted = false;
    res.on("close", () => {
      if (!res.writableFinished) aborted = true;
    });
    try {
      for await (const ev of runtime.jj.respond(message, req.body?.conversation_id, req.body?.source || "text", {
          helperSession: helper.activeHelper(req.sessionID),
          device: req.body?.device === "phone" ? "phone" : "desktop",
        })) {
        if (aborted) break;
        res.write(`${JSON.stringify(ev)}\n`);
      }
    } catch (err) {
      if (!aborted) res.write(`${JSON.stringify({ type: "error", error: String(err.message || err) })}\n`);
    }
    if (!res.writableEnded) res.end();
  });

  app.post("/api/save-decision", async (req, res) => {
    await runtime.status.begin("jj", "save-decision");
    try {
      const result = await runtime.jj.resolveSave(
        req.body?.conversation_id,
        Boolean(req.body?.accept),
        req.body?.target_id || null,
      );
      if (!result.ok) return res.status(400).json({ error: result.error || "Could not resolve" });
      res.json(result);
    } finally {
      await runtime.status.end("jj", "save-decision");
    }
  });

  app.post("/api/search", async (req, res) => {
    await runtime.status.begin("finder", "manual-search");
    try {
      const results = await runtime.finder.search(req.body?.query || "", req.body?.exclude_id || null);
      res.json({ results });
    } finally {
      await runtime.status.end("finder", "manual-search");
    }
  });

  app.post("/api/web-search", async (req, res) => {
    const query = String(req.body?.query || "").trim();
    if (!query) return res.status(400).json({ error: "Query is empty" });
    await runtime.status.begin("finder", "web-search");
    try {
      const found = await webSearch.search(query);
      res.json(found);
    } catch (err) {
      res.status(502).json({ error: String(err.message || err), query, results: [] });
    } finally {
      await runtime.status.end("finder", "web-search");
    }
  });

  app.get("/api/tts/voices", (_req, res) => {
    res.json({ default: DEFAULT_NEURAL_VOICE, default_preset: "jarvis", voices: NEURAL_VOICES, presets: Object.values(VOICE_PRESETS) });
  });

  // v2.2 camera vision ("Hey JJ, look at this")
  const vision = runtime.vision || createVision();
  app.post("/api/vision", async (req, res) => {
    const image = String(req.body?.image_base64 || "").trim();
    if (!image) return res.status(400).json({ error: "Image is empty" });
    if (image.length > 11_000_000) return res.status(413).json({ error: "Image is too large" });
    await runtime.status.begin("jj", "vision");
    try {
      const result = await runtime.jj.vision(
        req.body?.prompt,
        image,
        req.body?.conversation_id || null,
        req.body?.source || "text",
        vision,
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: String(err.message || err) });
    } finally {
      await runtime.status.end("jj", "vision");
    }
  });
  app.get("/api/vision/status", (_req, res) => {
    res.json(vision.status());
  });

  // v2.2 false-wake auto-end: quietly discard a conversation that only holds junk from a false wake.
  app.post("/api/conversations/:cid/discard", async (req, res) => {
    const result = await runtime.jj.discardIfJunk(req.params.cid);
    runtime.bus.publish("conversations_changed", {});
    res.json(result);
  });

  async function sendTts(req, res, text, voice, preset) {
    const clean = String(text || "").trim();
    if (!clean) return res.status(400).json({ error: "Text is empty" });
    try {
      if (typeof tts.openStream === "function") {
        const spoken = await tts.openStream(clean, voice, preset);
        res.setHeader("Content-Type", spoken.mime || "audio/mpeg");
        res.setHeader("X-JJ-Voice", spoken.voice || DEFAULT_NEURAL_VOICE);
        res.setHeader("Cache-Control", "no-store");
        const stream = spoken.stream;
        const stop = () => {
          try { spoken.close?.(); } catch {}
          try { stream.destroy?.(); } catch {}
        };
        res.on("close", () => {
          if (!res.writableFinished) stop();
        });
        stream.on("error", () => {
          if (!res.headersSent) res.status(502).json({ error: "Neural TTS failed" });
          else res.end();
        });
        stream.pipe(res);
        return;
      }
      const spoken = await tts.synthesize(clean, voice, preset);
      res.setHeader("Content-Type", spoken.mime || "audio/mpeg");
      res.setHeader("X-JJ-Voice", spoken.voice || DEFAULT_NEURAL_VOICE);
      res.send(spoken.audio);
    } catch (err) {
      const code = err.code === "EINVAL" ? 400 : 502;
      if (!res.headersSent) res.status(code).json({ error: String(err.message || err) });
    }
  }

  app.get("/api/tts", async (req, res) => {
    await sendTts(req, res, req.query?.text, req.query?.voice, req.query?.preset);
  });

  app.post("/api/tts", async (req, res) => {
    await sendTts(req, res, req.body?.text, req.body?.voice, req.body?.preset);
  });

  app.post("/api/audio", upload.single("file"), async (req, res) => {
    const data = req.file?.buffer;
    if (!data || !data.length) return res.status(400).json({ error: "Empty recording" });
    let conversationId = req.body?.conversation_id || null;
    if (conversationId && !runtime.memory.getConversation(conversationId)) conversationId = null;
    const name = req.file.originalname || "rec.webm";
    let ext = name.includes(".") ? name.split(".").pop() : "webm";
    if (ext === "webm" && req.file.mimetype && req.file.mimetype.includes("mp4")) ext = "mp4";
    const duration = req.body?.duration != null ? Number(req.body.duration) : null;
    const meta = await runtime.memory.saveAudio(
      data,
      ext,
      conversationId,
      req.body?.transcript || "",
      Number.isFinite(duration) ? duration : null,
    );
    runtime.queue.submit("fixie", "process_audio", () => runtime.fixie.processAudio(meta.id));
    res.json({ ok: true, recording: meta });
  });

  app.get("/api/audio", (_req, res) => {
    const titles = Object.fromEntries(runtime.memory.listConversations().map((c) => [c.id, c.title]));
    const recs = runtime.memory.listAudio().map((r) => ({
      ...r,
      conversation_title: titles[r.conversation_id || ""] || "",
    }));
    res.json({
      recordings: recs,
      transcription: runtime.fixie.transcriptionStatus(),
      weekly: runtime.memory.weeklyStatus(),
    });
  });

  app.get("/api/audio/:aid/file", (req, res) => {
    const meta = runtime.memory.getAudioMeta(req.params.aid);
    const buf = runtime.memory.audioFileBytes(req.params.aid);
    if (!meta || !buf) return res.status(404).json({ error: "Original audio not available" });
    const ext = (meta.file || "").split(".").pop();
    res.setHeader("Content-Type", ext === "mp4" ? "audio/mp4" : "audio/webm");
    res.send(buf);
  });

  app.delete("/api/audio/:aid", async (req, res) => {
    if (!runtime.memory.getAudioMeta(req.params.aid)) {
      return res.status(404).json({ error: "Recording not found" });
    }
    const deleted = await runtime.memory.deleteAudioOriginal(req.params.aid);
    res.json({
      ok: true,
      deleted_original: deleted,
      kept: "transcript, metadata and conversation summary",
    });
  });

  app.get("/api/weekly-cleanup", (_req, res) => {
    res.json(runtime.memory.weeklyStatus());
  });

  app.post("/api/weekly-cleanup", async (req, res) => {
    const approve = Boolean(req.body?.approve);
    const result = await runtime.memory.weeklyResolve(approve);
    result.message = approve
      ? `Done. I deleted ${result.deleted_count} original recording(s) and kept all summaries.`
      : "Very well. I'll keep this week's recordings.";
    res.json(result);
  });

  app.get("/api/notes", (_req, res) => {
    res.json({ notes: runtime.memory.getNotes() });
  });

  app.get("/api/memory", (req, res) => {
    res.json({
      ...runtime.memory.statusPayload(),
      auth: authStatus(req),
      google_configured: googleConfigured(),
      allowed_email: allowedEmail() || null,
    });
  });

  // Always revalidate static files so a new deploy is picked up immediately (ETag keeps it cheap).
  app.use(express.static(PUBLIC_DIR, {
    index: "index.html",
    etag: true,
    setHeaders: (res) => res.setHeader("Cache-Control", "no-cache"),
  }));
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "Unknown API endpoint" });
  });
  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(PUBLIC_DIR, "index.html"));
  });

  app.use((err, _req, res, _next) => {
    res.status(500).json({ error: String(err.message || err) });
  });

  app.locals.runtime = runtime;
  return app;
}
