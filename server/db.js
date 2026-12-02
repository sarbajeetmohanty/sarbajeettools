import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './env.js';

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'app.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    price_label TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    monthly_limit INTEGER NOT NULL,
    max_input_chars INTEGER NOT NULL,
    deep_research INTEGER NOT NULL DEFAULT 0,
    library_access INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('owner','admin','user')),
    plan_id TEXT NOT NULL DEFAULT 'free' REFERENCES plans(id),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
    can_manage_users INTEGER NOT NULL DEFAULT 0,
    can_manage_library INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS hooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    text_key TEXT NOT NULL UNIQUE,
    visibility TEXT NOT NULL CHECK (visibility IN ('global','admin')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','analyzing','ready','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    source_note TEXT NOT NULL DEFAULT '',
    template TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    score INTEGER NOT NULL DEFAULT 0,
    analysis TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS hooks_status ON hooks(status, visibility);

  CREATE TABLE IF NOT EXISTS generations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    input TEXT NOT NULL,
    options TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
    stage TEXT NOT NULL DEFAULT 'queued',
    research TEXT,
    results TEXT,
    meta TEXT,
    error TEXT,
    deleted_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS generations_user ON generations(user_id, created_at);
`);

const seedPlan = db.prepare(`INSERT OR IGNORE INTO plans
  (id, name, price_label, tagline, monthly_limit, max_input_chars, deep_research, library_access, sort)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
seedPlan.run('free', 'Starter', '₹0', 'Try it on your next video', 5, 2000, 0, 0, 1);
seedPlan.run('pro', 'Creator', '₹999 / month', 'For people who publish every week', 100, 10000, 1, 1, 2);
seedPlan.run('studio', 'Studio', '₹2,499 / month', 'For teams and agencies', 500, 30000, 1, 1, 3);

/** Adds columns introduced after a database was first created. */
function addColumn(table, column, definition) {
  if (db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

if (addColumn('plans', 'price_usd_label', `TEXT NOT NULL DEFAULT ''`)) {
  const usd = db.prepare('UPDATE plans SET price_usd_label = ? WHERE id = ?');
  usd.run('$0', 'free');
  usd.run('$15 / month', 'pro');
  usd.run('$39 / month', 'studio');
  db.exec(`UPDATE plans SET tagline = 'Try it on your next video' WHERE id = 'free' AND tagline = 'Try the craft'`);
}
addColumn('users', 'requested_plan', 'TEXT');
addColumn('hooks', 'reference_url', `TEXT NOT NULL DEFAULT ''`);
addColumn('users', 'playbook', 'TEXT');
addColumn('hooks', 'examples', `TEXT NOT NULL DEFAULT ''`);
addColumn('hooks', 'views', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'creator', 'TEXT');
addColumn('hooks', 'video', 'TEXT');
addColumn('hooks', 'video_status', `TEXT NOT NULL DEFAULT ''`);
addColumn('hooks', 'video_error', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    generation_id INTEGER,
    hook TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'own',
    template_id INTEGER NOT NULL DEFAULT 0,
    format_name TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT '',
    views INTEGER NOT NULL DEFAULT 0,
    posted_url TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS posts_user ON posts(user_id, id);
`);
addColumn('hooks', 'format_id', 'INTEGER');

db.exec(`
  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    script TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    metrics TEXT NOT NULL DEFAULT '{}',
    graph BLOB,
    graph_type TEXT,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','global')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
    analysis TEXT,
    error TEXT,
    deleted_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reviews_user ON reviews(user_id, created_at);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS formats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    example TEXT NOT NULL,
    reference_url TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL CHECK (visibility IN ('global','admin')),
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);
addColumn('formats', 'frames', `TEXT NOT NULL DEFAULT '[]'`);
addColumn('formats', 'story', `TEXT NOT NULL DEFAULT ''`);
addColumn('formats', 'blueprint', `TEXT NOT NULL DEFAULT ''`);
addColumn('formats', 'cover', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE TABLE IF NOT EXISTS observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK (scope IN ('global','private')),
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS observations_scope ON observations(scope, id);
  CREATE INDEX IF NOT EXISTS observations_user ON observations(user_id, id);
`);
addColumn('hooks', 'platform', `TEXT NOT NULL DEFAULT 'all'`);
addColumn('formats', 'platform', `TEXT NOT NULL DEFAULT 'all'`);
addColumn('observations', 'platform', `TEXT NOT NULL DEFAULT 'all'`);

export const one = (sql, ...args) => db.prepare(sql).get(...args);
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);
export const now = () => Date.now();

export const nextMonthStart = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

export const monthStart = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};
