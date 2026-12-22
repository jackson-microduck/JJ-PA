import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { withServer } from "./helpers.js";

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

test("helper session/status report connected when the Mac helper is paired under another browser session", async () => {
  const srv = await withServer();
  try {
    const laptop = cookieJar();
    const l = await (await laptop.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
    await fetch(srv.base + "/api/helper/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: l.token, os: "mac", hostname: "Todd's MacBook" }),
    });

    const fresh = cookieJar();
    const own = await (await fresh.fetch(srv.base + "/api/helper/session", { method: "POST" })).json();
    assert.equal(own.connected, true, "POST /api/helper/session sees the active helper");
    assert.equal(own.os, "mac");
    const st = await (await fresh.fetch(srv.base + "/api/helper/status")).json();
    assert.equal(st.connected, true, "GET /api/helper/status sees the active helper");

    const ownToken = [...srv.runtime.helper.byToken.keys()].find((t) => t !== l.token);
    if (ownToken) {
      const st2 = await (await fresh.fetch(srv.base + "/api/helper/status?token=" + ownToken)).json();
      assert.equal(st2.connected, true, "stale own token does not hide the active helper");
    }
  } finally {
    await srv.close();
  }
});

test("frontend keeps polling helper status and exposes the top-left mic mute button", () => {
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(js, /api\("\/api\/helper\/status"\)/);
  assert.match(js, /if \(!connected\) startWaitPoll\(\);/);
  assert.match(html, /id="menuBtn"[\s\S]*?<\/button>\s*<button id="micMuteBtn"[^>]*aria-label="Mute microphone"/);
});
