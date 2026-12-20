/**
 * Shared event bus, background task queue, and live status tracker.
 * A system is "working" only while one of its tasks is actually executing.
 */

export const SYSTEMS = ["jj", "finder", "fixie"];

export class EventBus {
  constructor() {
    this._subs = new Set();
    this.history = [];
  }

  subscribe(listener) {
    this._subs.add(listener);
    return listener;
  }

  unsubscribe(listener) {
    this._subs.delete(listener);
  }

  publish(eventType, data = {}) {
    const event = { type: eventType, data: data || {}, ts: Date.now() / 1000 };
    this.history.push(event);
    if (this.history.length > 200) this.history.splice(0, this.history.length - 200);
    for (const listener of [...this._subs]) {
      try {
        listener(event);
      } catch {
        /* never let a subscriber crash the bus */
      }
    }
    return event;
  }
}

export class StatusTracker {
  constructor(bus) {
    this.bus = bus;
    this._counts = { jj: 0, finder: 0, fixie: 0 };
    this._tasks = { jj: [], finder: [], fixie: [] };
    this.log = [];
  }

  state(system) {
    return this._counts[system] > 0 ? "working" : "idle";
  }

  snapshot() {
    return { jj: this.state("jj"), finder: this.state("finder"), fixie: this.state("fixie") };
  }

  async begin(system, label = "") {
    this._counts[system] = (this._counts[system] || 0) + 1;
    this._tasks[system].push(label);
    if (this._counts[system] === 1) {
      this.log.push([system, "working"]);
      this.bus.publish("status", { system, state: "working", systems: this.snapshot() });
    }
  }

  async end(system, label = "") {
    this._counts[system] = Math.max(0, (this._counts[system] || 0) - 1);
    const idx = this._tasks[system].indexOf(label);
    if (idx >= 0) this._tasks[system].splice(idx, 1);
    if (this._counts[system] === 0) {
      this.log.push([system, "idle"]);
      this.bus.publish("status", { system, state: "idle", systems: this.snapshot() });
    }
  }
}

export class TaskQueue {
  constructor(status, bus, workers = 3) {
    this.status = status;
    this.bus = bus;
    this.workersN = workers;
    this.queue = [];
    this._waiters = [];
    this._ids = 1;
    this.completed = [];
    this.pending = 0;
    this._running = 0;
    this._started = false;
    this._stopped = false;
    this._idleWaiters = [];
  }

  async start() {
    this._started = true;
    this._stopped = false;
    this._pump();
  }

  async stop() {
    this._stopped = true;
    this._started = false;
    this.queue.length = 0;
  }

  submit(system, name, factory, meta = {}) {
    const tid = this._ids++;
    this.pending += 1;
    this.queue.push({ id: tid, system, name, factory, meta });
    this._pump();
    return tid;
  }

  join() {
    if (this.pending === 0 && this._running === 0) return Promise.resolve();
    return new Promise((resolve) => this._idleWaiters.push(resolve));
  }

  _pump() {
    if (!this._started || this._stopped) return;
    while (this._running < this.workersN && this.queue.length) {
      const task = this.queue.shift();
      this._running += 1;
      this._run(task).finally(() => {
        this._running -= 1;
        this._pump();
        if (this.pending === 0 && this._running === 0) {
          const waiters = this._idleWaiters.splice(0);
          for (const w of waiters) w();
        }
      });
    }
  }

  async _run(task) {
    const system = task.system;
    await this.status.begin(system, task.name);
    const record = { id: task.id, system, name: task.name, ok: true };
    try {
      record.result = await task.factory();
    } catch (exc) {
      record.ok = false;
      record.error = String(exc && exc.message ? exc.message : exc);
      this.bus.publish("task_error", { system, name: task.name, error: record.error });
    }
    await this.status.end(system, task.name);
    this.completed.push(record);
    if (this.completed.length > 200) this.completed.splice(0, this.completed.length - 200);
    this.pending -= 1;
  }
}
