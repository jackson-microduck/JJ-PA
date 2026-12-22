import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withServer } from "./helpers.js";
import { buildMacAppZip, macAppLauncherScript, macAppPayloadText } from "../src/mac-app.js";

function cookieJar() {
  let cookie = "";
  return {
    async fetch(url, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (cookie) headers.cookie = cookie;
      const r = await fetch(url, { ...opts, headers });
      const sc = r.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      return r;
    },
  };
}

function extractZip(buf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jj-mac-app-"));
  const zipPath = path.join(dir, "JJ-PA-Mac.zip");
  fs.writeFileSync(zipPath, buf);
  execFileSync("unzip", ["-q", zipPath, "-d", dir]);
  return { dir, zipPath };
}

const UNSAFE = [
  /\bpython3?\b/,
  /\bgit\b/,
  /\bxcode-select\b/,
  /\bclang\b/,
  /\bxcrun\b/,
  /\bswiftc?\b/,
  /\/usr\/bin\/python/,
  /\/usr\/bin\/git/,
];

test("Mac app launcher uses built-in tools and never invokes CLT shims", () => {
  const script = macAppLauncherScript("https://jj-pa.onrender.com", "tok_abc-123");
  assert.ok(script.startsWith("#!/bin/bash"));
  for (const re of UNSAFE) assert.equal(re.test(script), false, String(re));
  assert.match(script, /\/Applications\/JJ-PA\.app/);
  assert.match(script, /\$HOME\/\.jj-pa-helper/);
  assert.match(script, /JJ_HELPER_NO_PYTHON=1/);
  assert.match(script, /\/api\/helper\/download\?os=mac&token=\$TOKEN/);
  assert.match(script, /persistent-apps/);
  assert.match(script, /Delete :persistent-apps:/);
  assert.match(script, /killall Dock/);
  assert.match(script, /CGDisplayIsBuiltin/);
  assert.match(script, /AXFullScreen/);
  assert.match(script, /--app=/);
  assert.match(script, /SERVER='https:\/\/jj-pa\.onrender\.com'/);
  assert.match(script, /TOKEN='tok_abc-123'/);
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jj-mac-launch-")), "JJ-PA");
  fs.writeFileSync(tmp, script);
  execFileSync("bash", ["-n", tmp]);
});

test("generated Mac app zip has a real bundle, icon, pairing, and executable launcher", () => {
  const pack = buildMacAppZip("https://jj-pa.onrender.com", "pair-token-99");
  assert.equal(pack.filename, "JJ-PA-Mac.zip");
  assert.equal(pack.type, "application/zip");
  const { dir } = extractZip(pack.body);
  const app = path.join(dir, "JJ-PA.app");
  const plist = fs.readFileSync(path.join(app, "Contents", "Info.plist"), "utf8");
  const launcher = fs.readFileSync(path.join(app, "Contents", "MacOS", "JJ-PA"), "utf8");
  const pairing = fs.readFileSync(path.join(app, "Contents", "Resources", "pairing.txt"), "utf8");
  const icns = fs.readFileSync(path.join(app, "Contents", "Resources", "AppIcon.icns"));
  assert.match(plist, /<string>JJ-PA<\/string>/);
  assert.match(plist, /<string>com\.jjpa\.mac<\/string>/);
  assert.match(plist, /<string>AppIcon<\/string>/);
  assert.match(plist, /<string>JJ-PA<\/string>/);
  assert.equal(fs.readFileSync(path.join(app, "Contents", "PkgInfo"), "utf8"), "APPL????");
  assert.equal(icns.subarray(0, 4).toString("ascii"), "icns");
  assert.ok(icns.length > 1000);
  assert.match(pairing, /SERVER=https:\/\/jj-pa\.onrender\.com/);
  assert.match(pairing, /TOKEN=pair-token-99/);
  assert.match(launcher, /TOKEN='pair-token-99'/);
  const mode = fs.statSync(path.join(app, "Contents", "MacOS", "JJ-PA")).mode & 0o111;
  assert.ok(mode, "launcher must be executable");
  const listing = execFileSync("zipinfo", ["-l", path.join(dir, "JJ-PA-Mac.zip")], { encoding: "utf8" });
  assert.match(listing, /JJ-PA\.app\/Contents\/MacOS\/JJ-PA/);
  const payload = macAppPayloadText("https://jj-pa.onrender.com", "pair-token-99");
  for (const re of UNSAFE) assert.equal(re.test(payload), false, "payload " + re);
  execFileSync("bash", ["-n", path.join(app, "Contents", "MacOS", "JJ-PA")]);
});

test("GET /api/helper/mac-app returns a pre-paired zip for the browser session", async () => {
  const srv = await withServer();
  try {
    const jar = cookieJar();
    const session = await (await jar.fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    assert.ok(session.token);
    const res = await jar.fetch(`${srv.base}/api/helper/mac-app?token=${session.token}`, {
      headers: { "x-forwarded-proto": "https" },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition"), /attachment; filename="JJ-PA-Mac\.zip"/);
    assert.match(res.headers.get("content-type"), /zip/);
    const buf = Buffer.from(await res.arrayBuffer());
    const { dir } = extractZip(buf);
    const launcher = fs.readFileSync(path.join(dir, "JJ-PA.app", "Contents", "MacOS", "JJ-PA"), "utf8");
    const pairing = fs.readFileSync(path.join(dir, "JJ-PA.app", "Contents", "Resources", "pairing.txt"), "utf8");
    assert.match(launcher, new RegExp(`TOKEN='${session.token}'`));
    assert.match(pairing, new RegExp(`TOKEN=${session.token}`));
    assert.match(launcher, /SERVER='https:\/\/127\.0\.0\.1:\d+'/);
    for (const re of UNSAFE) assert.equal(re.test(launcher), false, String(re));

    const other = await (await fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    assert.notEqual(other.token, session.token);
    const res2 = await fetch(`${srv.base}/api/helper/mac-app?token=${other.token}`);
    const buf2 = Buffer.from(await res2.arrayBuffer());
    const extracted = extractZip(buf2);
    const launcher2 = fs.readFileSync(path.join(extracted.dir, "JJ-PA.app", "Contents", "MacOS", "JJ-PA"), "utf8");
    assert.match(launcher2, new RegExp(`TOKEN='${other.token}'`));
  } finally {
    await srv.close();
  }
});

test("webpage exposes a Download Mac App control without dropping the helper download", async () => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
  assert.match(html, /id="helperMacAppBtn"/);
  assert.match(html, /Download Mac App/);
  assert.match(html, /\/api\/helper\/mac-app/);
  assert.match(html, /id="helperDownloadBtn"/);
  assert.match(html, /Download for Mac/);
  assert.match(js, /helperMacAppBtn/);
  assert.match(js, /\/api\/helper\/mac-app/);
  assert.match(js, /JJ-PA-Mac\.zip/);
  assert.match(js, /os = os === "win" \? "mac" : "win"; if \(hint\) hint\.hidden = true; renderOs\(\);/);
  assert.match(css, /\.helper-btn\.primary/);
  const srv = await withServer();
  try {
    const home = await fetch(`${srv.base}/`);
    const page = await home.text();
    assert.match(page, /Download Mac App/);
    assert.match(page, /id="helperMacAppBtn"/);
  } finally {
    await srv.close();
  }
});
