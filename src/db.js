import { config } from './config.js';
import { randomUUID } from 'node:crypto';
import { keyFromSeed, authorizedLine, openTunnel } from './tunnel.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('writer','approver')), password TEXT,
    invite_hash TEXT, invite_expires TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS approved BOOLEAN NOT NULL DEFAULT true`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS posts (
    id SERIAL PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, topic TEXT NOT NULL,
    figure TEXT NOT NULL DEFAULT '', caption TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea','draft','review','approved','published')),
    rev INT NOT NULL DEFAULT 1, edited_by INT REFERENCES users(id) ON DELETE SET NULL,
    edited_name TEXT NOT NULL DEFAULT '', approved_name TEXT NOT NULL DEFAULT '',
    live JSONB, live_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS posts_live ON posts (live_at DESC) WHERE live IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS questions (
    id SERIAL PRIMARY KEY, body TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '', ward TEXT NOT NULL DEFAULT '',
    answered BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS subscribers (
    id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  // Filled in by cpanel/notify.py once an email about the row has gone out.
  `ALTER TABLE questions ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ`,
  `ALTER TABLE subscribers ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, data BYTEA NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`
];

let run, close = async () => {};

export async function connect({ memory = false } = {}) {
  const env = process.env;
  const seed = !memory && env.SSH_KEY_SEED ? keyFromSeed(env.SSH_KEY_SEED) : null;
  // Safe to log: this is the public half. It goes in ~/.ssh/authorized_keys on the database server.
  if (seed) console.log(`Database access key: ${authorizedLine(seed.publicKey)}`);
  const needed = ['SSH_HOST', 'SSH_USER', 'SSH_FINGERPRINT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
  const missing = needed.filter((k) => !env[k]);
  const remote = !memory && seed && !missing.length;
  if (!memory && !remote && missing.length < needed.length) console.log(`cPanel database not in use yet. Still missing: ${missing.join(', ') || 'SSH_KEY_SEED'}`);
  if (remote || (env.DATABASE_URL && !memory)) {
    const { default: pg } = await import('pg');
    let tunnel;
    if (remote) {
      tunnel = await openTunnel({ host: env.SSH_HOST, port: Number(env.SSH_PORT) || 22, username: env.SSH_USER, privateKey: seed.privateKey, fingerprint: env.SSH_FINGERPRINT, target: Number(env.DB_PORT) || 5432 });
      console.log('Using the cPanel database.');
    }
    const pool = new pg.Pool({
      ...(remote ? { host: '127.0.0.1', port: tunnel.port, database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD, max: 4 }
        : { connectionString: env.DATABASE_URL, max: 8, ssl: env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined }),
      connectionTimeoutMillis: 20000, idleTimeoutMillis: 60000, keepAlive: true
    });
    pool.on('error', (e) => console.error('Database connection error:', e.message));
    run = (text, values) => pool.query(text, values);
    close = async () => { await pool.end(); tunnel?.close(); };
  } else {
    if (config.production) throw new Error('DATABASE_URL is not set.');
    // Local development and tests: Postgres running inside Node, nothing to install.
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite(memory ? undefined : './data');
    run = (text, values) => db.query(text, values);
    close = () => db.close();
  }
  for (const statement of SCHEMA) await run(statement);
  // The first address comes from the server; after that it belongs to the Settings page.
  if (env.NOTIFY_EMAIL) await run(`INSERT INTO settings (key, value) VALUES ('notify_email', $1) ON CONFLICT (key) DO NOTHING`, [env.NOTIFY_EMAIL.trim().toLowerCase()]);
}

// Removes the sample posts added while testing. Anything a person has rewritten is kept.
export async function clearSamples() {
  if (!(await one(`DELETE FROM settings WHERE key = 'seeded' RETURNING key`))) return;
  const gone = await rows(`DELETE FROM posts WHERE edited_name = 'Sample post' AND edited_by IS NULL RETURNING id`);
  console.log(`Removed ${gone.length} sample posts.`);
}

export const rows = async (text, ...values) => (await run(text, values)).rows;
export const one = async (text, ...values) => (await rows(text, ...values))[0];
export const disconnect = () => close();

const DEFAULTS = { whatsapp: '', email: '', second_review: 'no', notify_email: '' };
export async function getSettings() {
  const found = await rows('SELECT key, value FROM settings');
  return { ...DEFAULTS, ...Object.fromEntries(found.map((r) => [r.key, r.value])) };
}
export const setSetting = (key, value) =>
  rows('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', key, value);

export const slugify = (s) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 70).replace(/^-+|-+$/g, '') || 'post';

export async function freeSlug(title, id = 0) {
  const base = slugify(title);
  const taken = await one('SELECT 1 FROM posts WHERE slug = $1 AND id <> $2', base, id);
  return taken ? `${base}-${randomUUID().slice(0, 6)}` : base;
}
