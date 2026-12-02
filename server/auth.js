import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './env.js';
import { one, run, now, monthStart, nextMonthStart } from './db.js';
import { fail, text } from './http.js';

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
const COOKIE = 'hs_session';

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export const validEmail = (value) => {
  const email = text(value, 'Email', { max: 160 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
  return email;
};

// Passwords that are guessed first. A long password built on one of these is still weak.
const COMMON = ['password', 'passw0rd', 'qwerty', 'letmein', 'welcome', 'iloveyou', 'admin', 'login', 'abc123', '123456', '111111', '000000', 'monkey', 'dragon', 'football', 'india', 'sachin', 'krishna', 'shiva', 'hooksmith'];

export const validPassword = (value) => {
  if (typeof value !== 'string' || value.length < 10) fail(400, 'Password must be at least 10 characters.');
  if (value.length > 200) fail(400, 'Password is too long.');
  const flat = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(.)\1+$/.test(flat) || '01234567890123456789'.includes(flat) || '98765432109876543210'.includes(flat) || 'abcdefghijklmnopqrstuvwxyz'.includes(flat) || COMMON.some((w) => flat === w || (flat.startsWith(w) && flat.length - w.length <= 3))) {
    fail(400, 'That password is too easy to guess. Use a longer, less common one.');
  }
  return value;
};

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function cookie(req, value, maxAge) {
  // Secure whenever the site address is https, or the proxy says the visit came over https.
  const secure = /^https:/i.test(config.siteUrl) || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https');
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

const readToken = (req) =>
  String(req.headers.cookie || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);

export function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  run('DELETE FROM sessions WHERE expires_at < ?', now());
  run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha(token), userId, now() + SESSION_DAYS * 864e5);
  run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), userId);
  res.setHeader('set-cookie', cookie(req, token, SESSION_DAYS * 86400));
}

export function endSession(req, res) {
  const token = readToken(req);
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  res.setHeader('set-cookie', cookie(req, '', 0));
}

export const endOtherSessions = (req, userId) =>
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, sha(readToken(req) || ''));

export function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const user = one(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    sha(token),
    now()
  );
  return user && user.status === 'active' ? user : null;
}

export const isAdmin = (user) => user.role === 'owner' || user.role === 'admin';

export const usedThisMonth = (userId) =>
  ['generations', 'reviews'].reduce(
    (total, table) =>
      total + one(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND created_at >= ? AND status <> 'failed'`, userId, monthStart()).n,
    0
  );

/** The user object the browser receives. Never includes the password hash. */
export function publicUser(user) {
  const plan = one('SELECT * FROM plans WHERE id = ?', user.plan_id);
  const admin = isAdmin(user);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    permissions: {
      admin,
      manageUsers: user.role === 'owner' || (admin && !!user.can_manage_users),
      manageLibrary: user.role === 'owner' || (admin && !!user.can_manage_library),
      manageTeam: user.role === 'owner',
      managePlans: user.role === 'owner',
      browseLibrary: admin || !!plan.library_access,
    },
    plan: admin
      ? { id: 'admin', name: 'Admin', monthly_limit: null, max_input_chars: 40000, deep_research: 1 }
      : plan,
    used: usedThisMonth(user.id),
    resetsAt: nextMonthStart(),
    requestedPlan: admin ? null : user.requested_plan,
    planRequests:
      user.role === 'owner' || (admin && user.can_manage_users)
        ? one(`SELECT COUNT(*) AS n FROM users WHERE role = 'user' AND requested_plan IS NOT NULL`).n
        : 0,
  };
}

export const requireUser = (ctx) => {
  ctx.user = currentUser(ctx.req);
  if (!ctx.user) fail(401, 'Please sign in.');
};

export const requireAdmin = (ctx) => {
  requireUser(ctx);
  if (!isAdmin(ctx.user)) fail(403, 'Admins only.');
};

export const requireOwner = (ctx) => {
  requireUser(ctx);
  if (ctx.user.role !== 'owner') fail(403, 'Only the main admin can do this.');
};

// First run: the main admin is created with a one-time code shown in the server terminal.
const codeFile = path.join(config.dataDir, 'setup-code.txt');
export const hasOwner = () => !!one(`SELECT 1 FROM users WHERE role = 'owner'`);

export function setupCode() {
  if (hasOwner()) return null;
  if (!fs.existsSync(codeFile)) fs.writeFileSync(codeFile, crypto.randomBytes(8).toString('hex').toUpperCase());
  return fs.readFileSync(codeFile, 'utf8').trim();
}

export const clearSetupCode = () => fs.rmSync(codeFile, { force: true });
