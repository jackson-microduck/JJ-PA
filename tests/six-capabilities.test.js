import test from "node:test";
import assert from "node:assert/strict";
import { parseComputerCommands, validateCommand, buildHelperScript } from "../src/helper.js";
import { parseMessagesCommands, detectGuardedRequest } from "../src/mac-commands.js";
import { MacReplica } from "../training/mac-replica.js";
import { runSixCapabilityTraining } from "../training/six-capabilities.mjs";
import { runTinkercadWave3 } from "../training/tinkercad-wave3.mjs";
import { isVisionTrigger } from "../src/transcript.js";
import { FIRST_TOKEN_TIMEOUT_MS } from "../src/ai/free.js";

test("six capabilities: parsers, replica, vision, Tinkercad, Bambu, screen, iMessage", async () => {
  const res = await runSixCapabilityTraining();
  assert.equal(res.failed.length, 0, "Failed: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.equal(res.passed, res.total);
  assert.ok(res.total >= 30);
});

test("Tinkercad Wave 3 common designs stay within 0.05mm and build quickly", async () => {
  const res = await runTinkercadWave3();
  assert.equal(res.failed.length, 0, "Failed: " + res.failed.map((f) => f.name + ": " + f.error).join("; "));
  assert.ok(res.total >= 8);
  assert.ok(res.maxErrorMm <= 0.05);
});

test("camera vision triggers and helper script stay free of python3 for new Mac actions", () => {
  assert.equal(isVisionTrigger("Hey JJ, look at this"), true);
  const mac = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok").body;
  assert.match(mac, /chrome_tab\)/);
  assert.match(mac, /open -a "Google Chrome"/);
  assert.match(mac, /bambu\)/);
  assert.match(mac, /Waffles/);
  assert.match(mac, /screen\)/);
  assert.match(mac, /JJ_MESSAGES_DRAFT/);
  assert.match(mac, /delay 0\.12/);
});

test("iMessage draft phrasings never send unless click send is explicit", () => {
  const d = parseMessagesCommands("draft a message to Alex saying see you at 5");
  assert.equal(d[0].args.op, "draft");
  assert.equal(detectGuardedRequest("send a message to Alex"), "send");
  const send = parseComputerCommands("draft a message to Alex saying hi and click send");
  assert.equal(send[1].args.explicit_send, true);
});

test("Bambu print validation and Chrome tab validation reject injection", () => {
  assert.equal(validateCommand({ action: "bambu", args: { op: "print" } }), null);
  assert.ok(validateCommand({ action: "bambu", args: { op: "print", confirm: true } }));
  assert.equal(validateCommand({ action: "chrome_tab", args: { op: "switch", query: "x; rm -rf /" } }), null);
  assert.equal(validateCommand({ action: "screen", args: { op: "click", target: "OK; reboot" } }), null);
});

test("Mac replica covers Chrome switch/close, screen roam, Bambu Waffles, and Messages contact lookup", () => {
  const mac = new MacReplica();
  mac.execute({ action: "open_url", args: { url: "https://www.youtube.com/", mode: "tab" } });
  mac.execute({ action: "chrome_tab", args: { op: "next" } });
  mac.execute({ action: "chrome_tab", args: { op: "prev" } });
  mac.execute({ action: "screen", args: { op: "switch", app: "Google Chrome" } });
  assert.equal(mac.frontmostApp, "Google Chrome");
  mac.execute({ action: "bambu", args: { op: "open_file" } });
  mac.execute({ action: "bambu", args: { op: "slice" } });
  mac.execute({ action: "bambu", args: { op: "print", confirm: true } });
  assert.equal(mac.bambu.printing, true);
  mac.execute({ action: "messages", args: { op: "draft", to: "mom", body: "On my way" } });
  assert.equal(mac.messagesState.currentDraft.to, "Mom");
});

test("free AI first-token timeout is tightened for faster replies", () => {
  assert.ok(FIRST_TOKEN_TIMEOUT_MS <= 5000);
});
