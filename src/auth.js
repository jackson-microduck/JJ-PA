/** Google OAuth 2.0 helpers for Sign in with Google + Drive memory. */

import crypto from "node:crypto";
import { google } from "googleapis";
import {
  GOOGLE_SCOPES,
  allowedEmail,
  env,
  googleConfigured,
  publicAppUrl,
} from "./config.js";
import { DriveStore, GoogleDriveApi } from "./storage/drive.js";

export function redirectUri(req) {
  const explicit = env("GOOGLE_REDIRECT_URI");
  if (explicit) return explicit;
  const appUrl = publicAppUrl();
  if (appUrl) return `${appUrl.replace(/\/$/, "")}/auth/google/callback`;
  const proto = (req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
  const host = (req.get("x-forwarded-host") || req.get("host") || "localhost").split(",")[0].trim();
  return `${proto}://${host}/auth/google/callback`;
}

export function oauthClient(req) {
  return new google.auth.OAuth2(env("GOOGLE_CLIENT_ID"), env("GOOGLE_CLIENT_SECRET"), redirectUri(req));
}

export function authStatus(req) {
  const user = req.session?.user || null;
  return {
    configured: googleConfigured(),
    signed_in: Boolean(user?.email),
    email: user?.email || null,
    name: user?.name || null,
    allowed_email: allowedEmail() || null,
    drive_ready: Boolean(req.session?.driveReady),
  };
}

export function requireAllowedUser(req, res, next) {
  const allow = allowedEmail();
  if (!allow) return next();
  const email = (req.session?.user?.email || "").toLowerCase();
  if (email && email === allow) return next();
  if (["/api/helper/register", "/api/helper/poll", "/api/helper/result"].includes(req.path)) return next(); // helper authenticates with its paired token
  if (req.path === "/api/health" || req.path.startsWith("/auth/") || req.path.startsWith("/public")) return next();
  if (req.path.startsWith("/api/")) {
    return res.status(401).json({ error: "Please sign in with the allowed Google account." });
  }
  return next();
}

export function mountAuth(app, { onDriveReady, onDriveLost }) {
  app.get("/auth/google", (req, res) => {
    if (!googleConfigured()) {
      return res.status(503).send("Google OAuth is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
    }
    const state = crypto.randomBytes(16).toString("hex");
    req.session.oauthState = state;
    const client = oauthClient(req);
    const url = client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: GOOGLE_SCOPES,
      state,
    });
    req.session.save(() => res.redirect(url));
  });

  app.get("/auth/google/callback", async (req, res) => {
    try {
      if (!googleConfigured()) return res.redirect("/?auth=unconfigured");
      if (!req.query.state || req.query.state !== req.session.oauthState) {
        return res.redirect("/?auth=state");
      }
      const client = oauthClient(req);
      const { tokens } = await client.getToken(String(req.query.code || ""));
      client.setCredentials(tokens);
      const oauth2 = google.oauth2({ version: "v2", auth: client });
      const me = await oauth2.userinfo.get();
      const email = String(me.data.email || "").toLowerCase();
      const allow = allowedEmail();
      if (allow && email !== allow) {
        req.session.user = null;
        req.session.tokens = null;
        return res.redirect("/?auth=denied");
      }
      req.session.user = {
        email,
        name: me.data.name || email,
        picture: me.data.picture || null,
      };
      req.session.tokens = tokens;
      req.session.oauthState = null;
      try {
        const drive = google.drive({ version: "v3", auth: client });
        const store = new DriveStore(new GoogleDriveApi(drive));
        await store.ensureLayout();
        req.session.driveReady = true;
        if (onDriveReady) await onDriveReady(req, store);
      } catch (err) {
        req.session.driveReady = false;
        req.session.driveError = String(err.message || err);
      }
      req.session.save(() => res.redirect("/?auth=ok"));
    } catch (err) {
      res.redirect(`/?auth=error&reason=${encodeURIComponent(String(err.message || err).slice(0, 120))}`);
    }
  });

  app.post("/auth/logout", (req, res) => {
    req.session.user = null;
    req.session.tokens = null;
    req.session.driveReady = false;
    if (onDriveLost) onDriveLost(req);
    req.session.save(() => res.json({ ok: true }));
  });

  app.get("/api/auth/status", (req, res) => {
    res.json(authStatus(req));
  });
}

export async function driveStoreFromSession(req) {
  if (!googleConfigured() || !req.session?.tokens) return null;
  const client = oauthClient(req);
  client.setCredentials(req.session.tokens);
  client.on("tokens", (tokens) => {
    req.session.tokens = { ...req.session.tokens, ...tokens };
  });
  const drive = google.drive({ version: "v3", auth: client });
  const store = new DriveStore(new GoogleDriveApi(drive));
  await store.ensureLayout();
  return store;
}
