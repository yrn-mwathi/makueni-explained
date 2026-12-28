import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { one, rows } from './db.js';

const scrypt = promisify(scryptCb);
const COOKIE = 'mx_session';
const DAYS = 14;
export const MIN_PASSWORD = 10;

export const token = () => randomBytes(32).toString('base64url');
export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const same = (a, b) => timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await scrypt(password, salt, 64)).toString('base64')}`;
}
const DUMMY = await hashPassword(token());
export async function checkPassword(password, stored) {
  // Unknown accounts still do the work, so timing does not reveal which emails exist.
  const [salt, hash] = (stored || DUMMY).split(':').map((x) => Buffer.from(x, 'base64'));
  const ok = timingSafeEqual(await scrypt(password, salt, 64), hash);
  return ok && !!stored;
}

const cookieOptions = () => ({ httpOnly: true, sameSite: 'lax', secure: config.production, path: '/admin' });

export async function startSession(res, userId) {
  const t = token();
  await rows('DELETE FROM sessions WHERE expires_at < now()');
  await rows(`INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES ($1, $2, $3, now() + interval '${DAYS} days')`, sha(t), userId, token());
  res.cookie(COOKIE, t, { ...cookieOptions(), maxAge: DAYS * 864e5 });
}
const readCookie = (req) => (req.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

export async function endSession(req, res) {
  const t = readCookie(req);
  if (t) await rows('DELETE FROM sessions WHERE token_hash = $1', sha(t));
  res.clearCookie(COOKIE, cookieOptions());
}

export async function requireUser(req, res, next) {
  const t = readCookie(req);
  const user = t && await one(`SELECT u.id, u.name, u.email, u.role, s.csrf, (SELECT count(*)::int FROM users WHERE NOT approved) AS waiting FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND u.approved`, sha(t));
  if (!user) return res.redirect(303, '/admin/login');
  req.user = user;
  if (req.method !== 'GET' && req.method !== 'HEAD' && !same(req.get('x-csrf') || req.body?._csrf || '', user.csrf)) {
    return res.status(403).send('This form has expired. Go back, reload the page and try again.');
  }
  next();
}

export function requireApprover(req, res, next) {
  if (req.user.role !== 'approver') return res.status(403).send('Only an approver can do this.');
  next();
}

// Refuse form posts that come from another site.
export function sameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (req.method === 'POST' && origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* "null" origin */ }
    if (host !== req.get('host')) return res.status(403).send('Request refused.');
  }
  next();
}

const hits = new Map();
export const limit = (name, max, minutes) => (req, res, next) => {
  const now = Date.now(), key = `${name}:${req.ip}`;
  if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until < now) hits.set(key, { n: 1, until: now + minutes * 6e4 });
  else if (++h.n > max) return res.status(429).send('Too many tries. Please wait a few minutes and try again.');
  next();
};
