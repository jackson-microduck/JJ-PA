import test from "node:test";
import assert from "node:assert/strict";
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
    cookie() { return cookie; },
  };
}

async function chat(base, message, jar, device = "desktop") {
  const r = await jar.fetch(`${base}/api/chat`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, source: "voice", device }),
  });
  const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
  return lines.find((l) => l.type === "done") || lines.at(-1);
}

const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

// Pretend to be the Mac helper: answer the next polled command.
async function answerNext(base, token, output) {
  for (let i = 0; i < 50; i++) {
    const cmd = await (await fetch(`${base}/api/helper/poll?token=${token}`)).json();
    if (cmd && cmd.id) {
      await post(`${base}/api/helper/result`, { token, id: cmd.id, ok: true, output });
      return cmd;
    }
  }
  throw new Error("no command polled");
}

test("v2.3: phone session controls the connected MacBook helper remotely", async () => {
  const srv = await withServer();
  try {
    const laptop = cookieJar();
    const s = await (await laptop.fetch(`${srv.base}/api/helper/session`, { method: "POST" })).json();
    await post(`${srv.base}/api/helper/register`, { token: s.token, os: "mac", hostname: "Todd's Mac Neo" });

    const phone = cookieJar();
    await phone.fetch(`${srv.base}/api/health`);
    assert.notEqual(phone.cookie(), laptop.cookie(), "phone should be a different session");

    const cases = [
      ["AirPlay status", "airplay", "Built-in Retina Display;"],
      ["set volume to 40", "volume", ""],
      ["open Safari", "open_app", ""],
      ["list airplay devices", "airplay", "AirPlay devices on your Wi-Fi: Living Room TV, Living Room HomePod."],
    ];
    for (const [msg, action, output] of cases) {
      const chatP = chat(srv.base, msg, phone, "phone");
      const cmd = await answerNext(srv.base, s.token, output);
      assert.equal(cmd.action, action, msg);
      const d = await chatP;
      assert.equal(d.computer_control?.connected, true, msg + " -> " + d.reply);
      assert.equal(d.computer_control?.ok, true, msg + " -> " + d.reply);
      assert.ok(!d.helper_prompt, "phone must not get the Computer Control popup");
      if (output) assert.equal(d.reply, output);
    }
  } finally {
    await srv.close();
  }
});

test("v2.3: helper re-registration after server restart restores the connected helper", async () => {
  const laptop = cookieJar();
  let savedToken;
  const srv1 = await withServer();
  try {
    const s = await (await laptop.fetch(`${srv1.base}/api/helper/session`, { method: "POST" })).json();
    savedToken = s.token;
    await post(`${srv1.base}/api/helper/register`, { token: savedToken, os: "mac", hostname: "Todd's Mac Neo" });
  } finally {
    await srv1.close();
  }
  assert.match(savedToken, /^[A-Za-z0-9_-]{40,64}$/);

  const srv2 = await withServer(); // fresh process memory, like a Render cold start
  try {
    assert.equal(srv2.runtime.helper.get(savedToken), null);
    const reg = await post(`${srv2.base}/api/helper/register`, { token: savedToken, os: "mac", hostname: "Todd's Mac Neo" });
    assert.equal(reg.status, 200);
    const body = await reg.json();
    assert.equal(body.ok, true);
    assert.equal(body.connected, true);

    const bad = await post(`${srv2.base}/api/helper/register`, { token: "short", os: "mac" });
    assert.equal(bad.status, 404);

    const phone = cookieJar();
    const chatP = chat(srv2.base, "bluetooth status", phone, "phone");
    const cmd = await answerNext(srv2.base, savedToken, "Bluetooth is on. Devices: AirPods Pro (connected).");
    assert.equal(cmd.action, "bluetooth");
    const d = await chatP;
    assert.equal(d.reply, "Bluetooth is on. Devices: AirPods Pro (connected).");
  } finally {
    await srv2.close();
  }
});

test("v2.3: phone gets a clear message when no Mac helper is connected", async () => {
  const srv = await withServer();
  try {
    const phone = cookieJar();
    const d = await chat(srv.base, "open Safari", phone, "phone");
    assert.equal(d.reply, "Your MacBook helper isn't connected right now — wake your Mac or open JJ-PA on your laptop to control it remotely.");
    assert.ok(!d.helper_prompt);
  } finally {
    await srv.close();
  }
});
