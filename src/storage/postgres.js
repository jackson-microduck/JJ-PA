/**
 * Optional Neon/Postgres persistence. JSON documents live in jj_kv;
 * audio binaries live in jj_blobs. SSL is enabled for hosted Postgres.
 */

import pg from "pg";

const { Pool } = pg;

export function postgresSsl(connectionString) {
  if (!connectionString) return false;
  if (/localhost|127\.0\.0\.1/i.test(connectionString) && !/sslmode=require/i.test(connectionString)) {
    return false;
  }
  return { rejectUnauthorized: false };
}

export class PostgresStore {
  constructor(pool) {
    this.pool = pool;
    this.kind = "postgres";
    this.ready = false;
  }

  static async connect(connectionString) {
    const pool = new Pool({
      connectionString,
      ssl: postgresSsl(connectionString),
      max: 4,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 8_000,
    });
    const store = new PostgresStore(pool);
    await store.init();
    return store;
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS jj_kv (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS jj_blobs (
        key TEXT PRIMARY KEY,
        data BYTEA NOT NULL,
        mime TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    this.ready = true;
  }

  key(folder, filename) {
    return `${folder}/${filename}`;
  }

  async writeJson(folder, filename, obj) {
    await this.pool.query(
      `INSERT INTO jj_kv (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [this.key(folder, filename), JSON.stringify(obj)],
    );
  }

  async writeBytes(folder, filename, buf, mime = "application/octet-stream") {
    await this.pool.query(
      `INSERT INTO jj_blobs (key, data, mime, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, mime = EXCLUDED.mime, updated_at = now()`,
      [this.key(folder, filename), buf, mime],
    );
  }

  async writeText(folder, filename, text) {
    await this.writeJson(folder, filename, { text });
  }

  async readJson(folder, filename, fallback = null) {
    const r = await this.pool.query(`SELECT value FROM jj_kv WHERE key = $1`, [this.key(folder, filename)]);
    if (!r.rows.length) return fallback;
    return r.rows[0].value;
  }

  async readBytes(folder, filename) {
    const r = await this.pool.query(`SELECT data FROM jj_blobs WHERE key = $1`, [this.key(folder, filename)]);
    if (!r.rows.length) return null;
    return r.rows[0].data;
  }

  async readText(folder, filename) {
    const obj = await this.readJson(folder, filename, null);
    return obj && typeof obj.text === "string" ? obj.text : null;
  }

  async exists(folder, filename) {
    const k = this.key(folder, filename);
    const a = await this.pool.query(`SELECT 1 FROM jj_kv WHERE key = $1`, [k]);
    if (a.rows.length) return true;
    const b = await this.pool.query(`SELECT 1 FROM jj_blobs WHERE key = $1`, [k]);
    return b.rows.length > 0;
  }

  async deleteFile(folder, filename) {
    const k = this.key(folder, filename);
    const a = await this.pool.query(`DELETE FROM jj_kv WHERE key = $1`, [k]);
    const b = await this.pool.query(`DELETE FROM jj_blobs WHERE key = $1`, [k]);
    return a.rowCount + b.rowCount > 0;
  }

  async listFiles(folder, predicate = () => true) {
    const prefix = `${folder}/`;
    const kv = await this.pool.query(`SELECT key FROM jj_kv WHERE key LIKE $1`, [`${prefix}%`]);
    const blobs = await this.pool.query(`SELECT key FROM jj_blobs WHERE key LIKE $1`, [`${prefix}%`]);
    const names = new Set();
    for (const row of [...kv.rows, ...blobs.rows]) {
      const name = row.key.slice(prefix.length);
      if (name && !name.includes("/") && predicate(name)) names.add(name);
    }
    return [...names];
  }

  async close() {
    await this.pool.end();
  }
}

/** In-memory stand-in used by tests to exercise the Postgres adapter contract. */
export class MemoryPostgresStore {
  constructor() {
    this.kind = "postgres";
    this.ready = true;
    this.kv = new Map();
    this.blobs = new Map();
  }

  key(folder, filename) {
    return `${folder}/${filename}`;
  }

  async writeJson(folder, filename, obj) {
    this.kv.set(this.key(folder, filename), JSON.parse(JSON.stringify(obj)));
  }

  async writeBytes(folder, filename, buf) {
    this.blobs.set(this.key(folder, filename), Buffer.from(buf));
  }

  async writeText(folder, filename, text) {
    await this.writeJson(folder, filename, { text });
  }

  async readJson(folder, filename, fallback = null) {
    const k = this.key(folder, filename);
    return this.kv.has(k) ? JSON.parse(JSON.stringify(this.kv.get(k))) : fallback;
  }

  async readBytes(folder, filename) {
    const buf = this.blobs.get(this.key(folder, filename));
    return buf ? Buffer.from(buf) : null;
  }

  async exists(folder, filename) {
    const k = this.key(folder, filename);
    return this.kv.has(k) || this.blobs.has(k);
  }

  async deleteFile(folder, filename) {
    const k = this.key(folder, filename);
    const a = this.kv.delete(k);
    const b = this.blobs.delete(k);
    return a || b;
  }

  async listFiles(folder, predicate = () => true) {
    const prefix = `${folder}/`;
    const names = new Set();
    for (const key of [...this.kv.keys(), ...this.blobs.keys()]) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      if (name && !name.includes("/") && predicate(name)) names.add(name);
    }
    return [...names];
  }
}
