import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventBus, StatusTracker, TaskQueue } from "../src/bus.js";

describe("async bus and status", () => {
  it("tracks real working/idle transitions and runs tasks in parallel", async () => {
    const bus = new EventBus();
    const st = new StatusTracker(bus);
    const q = new TaskQueue(st, bus, 3);
    await q.start();
    assert.deepEqual(st.snapshot(), { jj: "idle", finder: "idle", fixie: "idle" });

    const job = (delay) => new Promise((resolve) => setTimeout(resolve, delay));
    const t0 = Date.now();
    q.submit("finder", "f", () => job(300));
    q.submit("fixie", "x", () => job(300));
    await new Promise((r) => setTimeout(r, 80));
    const snap = st.snapshot();
    assert.equal(snap.finder, "working");
    assert.equal(snap.fixie, "working");
    assert.equal(snap.jj, "idle");
    await q.join();
    assert.ok(Date.now() - t0 < 550, "tasks should run in parallel");
    assert.deepEqual(st.snapshot(), { jj: "idle", finder: "idle", fixie: "idle" });
    assert.ok(st.log.some(([s, state]) => s === "finder" && state === "working"));
    assert.ok(st.log.some(([s, state]) => s === "finder" && state === "idle"));

    q.submit("fixie", "boom", async () => {
      throw new Error("x");
    });
    await q.join();
    assert.equal(st.state("fixie"), "idle");
    assert.equal(q.completed.at(-1).ok, false);
    await q.stop();
  });
});
