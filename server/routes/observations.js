// Observations: notes on what works, pasted by people and used when hooks and scripts are written.
// An end user writes notes for themself. An admin can write for themself or for everyone.
import { all, one, run, now } from '../db.js';
import { fail, rateLimit } from '../http.js';
import { requireUser, isAdmin } from '../auth.js';
import { cleanScope } from '../platforms.js';

const MAX_LENGTH = 1500;
const MAX_PRIVATE = 60;
const MAX_GLOBAL = 100;

const shape = (o, user) => ({
  id: o.id, scope: o.scope, platform: o.platform, body: o.body, created_at: o.created_at,
  mine: o.user_id === user.id,
  canEdit: o.scope === 'private' ? o.user_id === user.id : isAdmin(user),
});

function readBody(body, user) {
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (text.length < 10) fail(400, 'Write the observation in a sentence or two.');
  if (text.length > MAX_LENGTH) fail(400, `Keep it under ${MAX_LENGTH} characters.`);
  // Only an admin can write for everyone. Anyone else writes for themself.
  const scope = isAdmin(user) && body.scope === 'global' ? 'global' : 'private';
  return { text, scope, platform: cleanScope(body.platform) };
}

function find(ctx) {
  const o = one('SELECT * FROM observations WHERE id = ?', Number(ctx.params.id));
  const allowed = o && (o.scope === 'private' ? o.user_id === ctx.user.id : isAdmin(ctx.user));
  if (!allowed) fail(404, 'Observation not found.');
  return o;
}

export default function (router) {
  router.get('/api/observations', requireUser, ({ user }) => ({
    observations: all(
      `SELECT * FROM observations WHERE scope = 'global' OR user_id = ? ORDER BY id DESC LIMIT 300`, user.id
    ).map((o) => shape(o, user)),
  }));

  router.post('/api/observations', requireUser, ({ user, body }) => {
    rateLimit(`observations:${user.id}`, 60, 60 * 60_000);
    const { text, scope, platform } = readBody(body, user);
    const count = scope === 'global'
      ? one(`SELECT COUNT(*) AS n FROM observations WHERE scope = 'global'`).n
      : one(`SELECT COUNT(*) AS n FROM observations WHERE scope = 'private' AND user_id = ?`, user.id).n;
    if (count >= (scope === 'global' ? MAX_GLOBAL : MAX_PRIVATE)) fail(409, 'You have reached the limit. Delete an old observation first.');
    const { lastInsertRowid } = run(
      'INSERT INTO observations (user_id, scope, platform, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      user.id, scope, platform, text, now(), now()
    );
    return { id: Number(lastInsertRowid) };
  });

  router.patch('/api/observations/:id', requireUser, (ctx) => {
    const o = find(ctx);
    const { text, platform } = readBody({ ...ctx.body, scope: o.scope }, ctx.user);
    run('UPDATE observations SET body = ?, platform = ?, updated_at = ? WHERE id = ?', text, platform, now(), o.id);
    return { ok: true };
  });

  router.del('/api/observations/:id', requireUser, (ctx) => {
    const o = find(ctx);
    run('DELETE FROM observations WHERE id = ?', o.id);
    return { ok: true };
  });
}
