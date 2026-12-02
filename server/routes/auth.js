import { all, one, run, now } from '../db.js';
import { fail, text, rateLimit, clientIp } from '../http.js';
import {
  hashPassword, checkPassword, validEmail, validPassword, startSession, endSession, endOtherSessions,
  currentUser, publicUser, requireUser, hasOwner, setupCode, clearSetupCode,
} from '../auth.js';
import { config } from '../env.js';

async function createUser({ name, email, password, role }) {
  const hash = await hashPassword(password);
  if (one('SELECT 1 FROM users WHERE email = ?', email)) fail(409, 'An account with this email already exists.');
  return Number(
    run('INSERT INTO users (name, email, pass_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', name, email, hash, role, now())
      .lastInsertRowid
  );
}

const CREATOR_LIMITS = { niche: 120, audience: 200, voice: 300, avoid: 200 };

/** The saved creator profile, trimmed and limited. */
function cleanCreator(body) {
  const out = {};
  for (const [key, max] of Object.entries(CREATOR_LIMITS)) {
    out[key] = typeof body[key] === 'string' ? body[key].trim().replace(/\s+/g, ' ').slice(0, max) : '';
  }
  const lines = Array.isArray(body.best_hooks) ? body.best_hooks : typeof body.best_hooks === 'string' ? body.best_hooks.split(/\r?\n/) : [];
  out.best_hooks = lines.map((l) => String(l).trim().slice(0, 200)).filter(Boolean).slice(0, 8);
  return out;
}

export default function (router) {
  router.get('/api/session', ({ req }) => {
    const user = currentUser(req);
    return { appName: config.appName, needsSetup: !hasOwner(), user: user ? publicUser(user) : null };
  });

  router.get('/api/plans', () => ({ plans: all('SELECT * FROM plans ORDER BY sort') }));

  router.post('/api/setup', async ({ req, res, body }) => {
    rateLimit(`setup:${clientIp(req)}`, 10, 15 * 60_000);
    if (hasOwner()) fail(403, 'The main admin already exists.');
    if (String(body.code || '').trim().toUpperCase() !== setupCode()) fail(403, 'That setup code is not correct.');
    const input = {
      name: text(body.name, 'Name', { max: 80 }),
      email: validEmail(body.email),
      password: validPassword(body.password),
      role: 'owner',
    };
    const hash = await hashPassword(input.password);
    if (hasOwner()) fail(403, 'The main admin already exists.');
    const id = Number(
      run('INSERT INTO users (name, email, pass_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', input.name, input.email, hash, 'owner', now())
        .lastInsertRowid
    );
    clearSetupCode();
    startSession(req, res, id);
    return { user: publicUser(one('SELECT * FROM users WHERE id = ?', id)) };
  });

  router.post('/api/signup', async ({ req, res, body }) => {
    rateLimit(`signup:${clientIp(req)}`, 8, 60 * 60_000);
    if (!hasOwner()) fail(403, 'The site is not set up yet.');
    const id = await createUser({
      name: text(body.name, 'Name', { max: 80 }),
      email: validEmail(body.email),
      password: validPassword(body.password),
      role: 'user',
    });
    startSession(req, res, id);
    return { user: publicUser(one('SELECT * FROM users WHERE id = ?', id)) };
  });

  router.post('/api/login', async ({ req, res, body }) => {
    const email = validEmail(body.email);
    rateLimit(`login:${clientIp(req)}:${email}`, 8, 15 * 60_000);
    // Slow down guessing spread over many addresses or many accounts.
    rateLimit(`login-account:${email}`, 25, 15 * 60_000);
    rateLimit(`login-address:${clientIp(req)}`, 60, 15 * 60_000);
    const user = one('SELECT * FROM users WHERE email = ?', email);
    const ok = await checkPassword(String(body.password || ''), user?.pass_hash || `${'0'.repeat(32)}:${'0'.repeat(128)}`);
    if (!user || !ok) fail(401, 'Email or password is incorrect.');
    if (user.status !== 'active') fail(403, 'This account is suspended. Please contact the admin.');
    startSession(req, res, user.id);
    return { user: publicUser(user) };
  });

  router.post('/api/logout', ({ req, res }) => {
    endSession(req, res);
    return { ok: true };
  });

  router.post('/api/account/password', requireUser, async ({ req, user, body }) => {
    rateLimit(`password:${user.id}`, 8, 15 * 60_000);
    if (!(await checkPassword(String(body.current || ''), user.pass_hash))) fail(403, 'Your current password is incorrect.');
    run('UPDATE users SET pass_hash = ? WHERE id = ?', await hashPassword(validPassword(body.next)), user.id);
    endOtherSessions(req, user.id);
    return { ok: true };
  });

  // Until online payment exists, people ask for a plan and an admin approves it.
  router.post('/api/account/plan-request', requireUser, ({ user, body }) => {
    rateLimit(`plan:${user.id}`, 20, 60 * 60_000);
    if (user.role !== 'user') fail(400, 'Admins already have unlimited access.');
    let wanted = null;
    if (body.plan_id) {
      wanted = one('SELECT id FROM plans WHERE id = ?', String(body.plan_id))?.id;
      if (!wanted || wanted === user.plan_id) fail(400, 'Choose a different plan.');
    }
    run('UPDATE users SET requested_plan = ? WHERE id = ?', wanted, user.id);
    return { ok: true };
  });

  router.get('/api/account/creator', requireUser, ({ user }) => ({
    creator: cleanCreator(user.creator ? JSON.parse(user.creator) : {}),
  }));

  router.patch('/api/account/creator', requireUser, ({ user, body }) => {
    rateLimit(`creator:${user.id}`, 60, 60 * 60_000);
    const creator = cleanCreator(body);
    run('UPDATE users SET creator = ? WHERE id = ?', JSON.stringify(creator), user.id);
    return { creator };
  });

  router.get('/api/account/export', requireUser, ({ res, user }) => {
    rateLimit(`export:${user.id}`, 10, 60 * 60_000);
    const parse = (s) => (s ? JSON.parse(s) : null);
    res.setHeader('content-disposition', 'attachment; filename="my-data.json"');
    return {
      exportedAt: new Date().toISOString(),
      profile: {
        name: user.name, email: user.email, role: user.role, plan: user.plan_id,
        createdAt: new Date(user.created_at).toISOString(),
      },
      runs: all('SELECT * FROM generations WHERE user_id = ? AND deleted_at IS NULL ORDER BY id', user.id).map((g) => ({
        createdAt: new Date(g.created_at).toISOString(), status: g.status, input: g.input,
        options: parse(g.options), research: parse(g.research), results: parse(g.results),
      })),
      reviews: all('SELECT * FROM reviews WHERE user_id = ? AND deleted_at IS NULL ORDER BY id', user.id).map((r) => ({
        createdAt: new Date(r.created_at).toISOString(), title: r.title, script: r.script, note: r.note,
        metrics: parse(r.metrics), analysis: parse(r.analysis),
        graph: r.graph ? `data:${r.graph_type};base64,${Buffer.from(r.graph).toString('base64')}` : null,
      })),
      playbook: parse(user.playbook),
      creator: parse(user.creator),
      posts: all('SELECT hook, source, views, posted_url, note, created_at FROM posts WHERE user_id = ?', user.id),
      savedHooks: all('SELECT text, visibility, reference_url, created_at FROM hooks WHERE created_by = ?', user.id),
    };
  });

  router.post('/api/account/delete', requireUser, async ({ req, res, user, body }) => {
    rateLimit(`delete:${user.id}`, 8, 15 * 60_000);
    if (user.role === 'owner') fail(403, 'The main admin account cannot be deleted.');
    if (!(await checkPassword(String(body.password || ''), user.pass_hash))) fail(403, 'That password is incorrect.');
    run('DELETE FROM users WHERE id = ?', user.id);
    endSession(req, res);
    return { ok: true };
  });
}
