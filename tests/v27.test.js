import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withServer, readNdjson } from "./helpers.js";
import { OfflineProvider } from "../src/ai/provider.js";
import { APP_VERSION } from "../src/config.js";
import {
  SIDE_BOTS, WORKER_PCS, SIDE_BOT_COUNT, WORKER_PC_COUNT, BOTS_PER_COMPUTER,
  threeDBots, isHiddenFromUser, route3dRequest, delegate3dWork,
} from "../src/sidebots.js";
import {
  SHAPE_NAMES, JACKSON_BOTS, parseReplicaRequest, buildBotReplica,
  WAFFLES_RULES, REPLICA_SPEC, TINKERCAD_WORKFLOW, lookupBot,
} from "../src/maker-3d.js";
import { validateCommand, buildHelperScript } from "../src/helper.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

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

describe("JJ-PA v2.7 hidden side-bot pool", () => {
  it("places 31 hidden side bots on 16 shared worker computers with at most 2 bots each", () => {
    assert.equal(APP_VERSION, "2.7");
    assert.equal(SIDE_BOT_COUNT, 31);
    assert.equal(WORKER_PC_COUNT, 16);
    assert.equal(BOTS_PER_COMPUTER, 2);
    assert.equal(SIDE_BOTS.length, 31);
    assert.equal(WORKER_PCS.length, 16);
    assert.deepEqual(WORKER_PCS.map((p) => p.id), Array.from({ length: 16 }, (_, i) => "worker-pc-" + String(i + 1).padStart(2, "0")));
    assert.equal(SIDE_BOTS.filter((b) => b.kind === "general").length, 25);
    assert.equal(threeDBots().length, 6);
    assert.deepEqual(threeDBots().map((b) => b.role), ["designer", "designer", "designer", "designer", "combiner", "printer"]);
    assert.equal(isHiddenFromUser(), true);
    for (const pc of WORKER_PCS) {
      assert.ok(pc.bots.length >= 1 && pc.bots.length <= 2, pc.id);
      assert.equal(pc.hidden, true);
    }
    assert.equal(WORKER_PCS.filter((p) => p.bots.length === 2).length, 15);
    const assigned = new Set(WORKER_PCS.flatMap((p) => p.bots));
    assert.equal(assigned.size, 31);
    for (const bot of SIDE_BOTS) {
      assert.equal(bot.hidden, true);
      assert.match(bot.workerPc, /^worker-pc-(0[1-9]|1[0-6])$/);
    }
  });
});

describe("JJ-PA v2.7 Maker 3D knowledge and side-bot delegation", () => {
  it("loads 27 shapes, 29 bot mappings, replica specs, Tinkercad offsets, and Waffles rules", () => {
    assert.equal(SHAPE_NAMES.length, 27);
    assert.equal(JACKSON_BOTS.length, 29);
    assert.equal(lookupBot("Osmo").shape, "teardrop");
    assert.equal(lookupBot("Osmo").color, "brown");
    assert.equal(lookupBot("Helix").shape, "sparkle");
    assert.equal(lookupBot("Maker").shape, "flower");
    assert.equal(lookupBot("Miles").shape, "square");
    assert.equal(REPLICA_SPEC.sizeMm, 50.8);
    assert.equal(REPLICA_SPEC.heightMm, 10);
    assert.equal(REPLICA_SPEC.eyeDepthMm, 1);
    assert.equal(REPLICA_SPEC.eyeLayers, 5);
    assert.equal(TINKERCAD_WORKFLOW.eyesRaiseZMm, 9);
    assert.equal(WAFFLES_RULES.preset, "Bambu Lab P1S 0.4 nozzle");
    assert.equal(WAFFLES_RULES.oneWindow, true);
    assert.equal(WAFFLES_RULES.neverMixPlaPetg, true);
    assert.equal(WAFFLES_RULES.checkAms, true);
    assert.equal(WAFFLES_RULES.clearBed, true);
    assert.equal(WAFFLES_RULES.confirmBeforeSend, true);
    assert.ok(read("src/maker-shapes.json").length < 40000);
  });

  it("routes Osmo / Waffles replica requests to the 3D side bots and builds watertight files", () => {
    const osmo = parseReplicaRequest("make a 3D model of Osmo");
    assert.equal(osmo.shape, "teardrop");
    assert.equal(osmo.color, "brown");
    const waffles = parseReplicaRequest("design a Grok Bot replica for Waffles");
    assert.equal(waffles.shape, "teardrop");
    assert.equal(waffles.forWaffles, true);
    const job = route3dRequest("make a 3D model of Osmo");
    assert.equal(job.type, "replica");
    const built = delegate3dWork(job);
    assert.equal(built.assigned.hidden, true);
    assert.equal(built.assigned.designers.length, 4);
    assert.equal(built.assigned.combiner, "combiner");
    assert.equal(built.assigned.printer, "bambu-printer");
    assert.equal(built.replica.check.bodyWatertight, true);
    assert.equal(built.replica.check.eyesWatertight, true);
    assert.deepEqual(built.replica.check.eyeZRangeMm, [9, 10]);
    assert.equal(built.replica.check.tinkercadEyesRaiseZMm, 9);
    assert.ok(Math.abs(built.replica.check.tinkercadEyesShiftXyMm[1] + 4.58) < 0.05);
    assert.match(built.replica.bodyStl, /^solid /);
    assert.match(built.replica.eyesStl, /^solid /);
    assert.ok(Buffer.isBuffer(built.replica.threeMf) && built.replica.threeMf.length > 100);
    assert.match(built.reply, /Bambu Lab P1S 0.4 nozzle/);
    assert.match(built.reply, /never mix PLA and PETG/);
    assert.equal(built.helperPlan.chrome.action, "sidebot_chrome");
    assert.equal(route3dRequest("make me a 40 mm box").type, "parametric");
    assert.doesNotMatch(read("src/jj.js"), /buildAndVerifyDesign/);
  });
});

describe("JJ-PA v2.7 isolated side-bot Chrome and chat routing", () => {
  let ctx;
  before(async () => { ctx = await withServer({ ai: new OfflineProvider() }); });
  after(async () => { await ctx.close(); });

  it("adds a CLT-safe hidden-display Chrome action with an isolated profile", () => {
    const cmd = validateCommand({ action: "sidebot_chrome", args: { op: "open", url: "https://www.tinkercad.com/dashboard" } });
    assert.equal(cmd.action, "sidebot_chrome");
    assert.match(cmd.args.url, /tinkercad\.com/);
    assert.equal(validateCommand({ action: "sidebot_chrome", args: { op: "open", url: "https://evil.example/" } }), null);
    const mac = buildHelperScript("mac", "https://jj-pa.onrender.com", "tok").body;
    const start = mac.indexOf("sidebot_chrome)");
    assert.ok(start > 0);
    const block = mac.slice(start, mac.indexOf("*) run_extended", start));
    for (const re of UNSAFE) assert.equal(re.test(block), false, String(re));
    assert.match(block, /sidebot-chrome/);
    assert.match(block, /user-data-dir/);
    assert.match(block, /open -na "Google Chrome"/);
    assert.match(block, /osascript|osa /);
    assert.match(mac, /bambu_one_window/);
    assert.match(mac, /Bambu Lab P1S 0.4 nozzle/);
    assert.match(mac, /never mix PLA and PETG/);
    assert.equal(validateCommand({ action: "bambu", args: { op: "print" } }), null);
    assert.ok(validateCommand({ action: "bambu", args: { op: "print", confirm: true } }));
  });

  it("lets JJ answer an Osmo replica request through the hidden 3D side bots", async () => {
    const r = await fetch(`${ctx.base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "make a 3D model of Osmo", source: "text" }),
    });
    assert.equal(r.status, 200);
    const events = await readNdjson(r);
    const done = events.find((e) => e.type === "done");
    assert.ok(done);
    assert.match(done.reply, /Osmo/);
    assert.match(done.reply, /teardrop/);
    assert.equal(done.replica.shape, "teardrop");
    assert.equal(done.sidebots.hidden, true);
    assert.equal(done.sidebots.printer, "bambu-printer");
    const stl = await fetch(`${ctx.base}${done.replica.bodyUrl}`);
    assert.equal(stl.status, 200);
    assert.match(await stl.text(), /solid /);
  });
});
