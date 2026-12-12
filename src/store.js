// Tiny key-value store for student accounts and their saved data.
//  - DATABASE_URL set (e.g. a free Neon Postgres database): data is kept in
//    one table and survives restarts and redeploys. Use this on Render.
//  - Otherwise: a JSON file (DATA_DIR/store.json, default ./data). Fine on your
//    own computer. On Render's free plan that file is wiped whenever the app
//    restarts, sleeps or redeploys, so accounts would disappear.
import fs from "node:fs/promises";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "store.json");

let backend = null;

async function filebackend() {
  let data = {};
  try { data = JSON.parse(await fs.readFile(FILE, "utf8")); } catch {}
  let writing = Promise.resolve();
  const save = () => {
    writing = writing.then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${FILE}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(data));
      await fs.rename(tmp, FILE);
    }).catch((err) => console.error("Store write failed:", err.message));
    return writing;
  };
  return {
    kind: "file",
    async get(k) { return k in data ? structuredClone(data[k]) : null; },
    async set(k, v) { data[k] = structuredClone(v); await save(); },
    async del(k) { delete data[k]; await save(); },
    async list(prefix) { return Object.keys(data).filter((k) => k.startsWith(prefix)).map((k) => ({ key: k, value: structuredClone(data[k]) })); },
  };
}

async function pgbackend(url) {
  const { default: pg } = await import("pg");
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new pg.Pool({ connectionString: url, max: 4, ssl: local || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false } });
  await pool.query("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v JSONB NOT NULL, updated TIMESTAMPTZ NOT NULL DEFAULT now())");
  return {
    kind: "postgres",
    async get(k) { const r = await pool.query("SELECT v FROM kv WHERE k = $1", [k]); return r.rows[0]?.v ?? null; },
    async set(k, v) { await pool.query("INSERT INTO kv (k, v, updated) VALUES ($1, $2, now()) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated = now()", [k, JSON.stringify(v)]); },
    async del(k) { await pool.query("DELETE FROM kv WHERE k = $1", [k]); },
    async list(prefix) {
      const r = await pool.query("SELECT k, v FROM kv WHERE k LIKE $1", [prefix.replace(/[\\%_]/g, "\\$&") + "%"]);
      return r.rows.map((x) => ({ key: x.k, value: x.v }));
    },
  };
}

export async function initStore() {
  if (backend) return backend;
  const url = process.env.DATABASE_URL;
  backend = url ? await pgbackend(url) : await filebackend();
  return backend;
}

export const storeKind = () => backend?.kind || "none";
export const db = {
  get: (k) => backend.get(k),
  set: (k, v) => backend.set(k, v),
  del: (k) => backend.del(k),
  list: (p) => backend.list(p),
};
