import { all, one, run, now, monthStart } from '../db.js';
import { fail, text } from '../http.js';
import { requireAdmin, requireOwner, publicUser, hashPassword, validEmail, validPassword } from '../auth.js';
import { geminiStatus } from '../gemini.js';

const needUserAccess = (user) => {
  if (!publicUser(user).permissions.manageUsers) fail(403, 'You do not have permission to manage users.');
};

const whole = (value, label, min, max) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} must be a whole number between ${min} and ${max}.`);
  return n;
};

export default function (router) {
  router.get('/api/admin/overview', requireAdmin, () => ({
    users: one(`SELECT COUNT(*) AS n FROM users WHERE role = 'user'`).n,
    admins: one(`SELECT COUNT(*) AS n FROM users WHERE role <> 'user'`).n,
    hooksReady: one(`SELECT COUNT(*) AS n FROM hooks WHERE status = 'ready'`).n,
    hooksGlobal: one(`SELECT COUNT(*) AS n FROM hooks WHERE status = 'ready' AND visibility = 'global'`).n,
    runsThisMonth: one(`SELECT COUNT(*) AS n FROM generations WHERE created_at >= ? AND status = 'done'`, monthStart()).n,
    planMix: all(`SELECT p.name, COUNT(u.id) AS n FROM plans p LEFT JOIN users u ON u.plan_id = p.id AND u.role = 'user'
                  GROUP BY p.id ORDER BY p.sort`),
    planRequests: one(`SELECT COUNT(*) AS n FROM users WHERE role = 'user' AND requested_plan IS NOT NULL`).n,
    gemini: geminiStatus(),
  }));

  router.get('/api/admin/users', requireAdmin, ({ user, query }) => {
    needUserAccess(user);
    const q = `%${(query.get('q') || '').trim().slice(0, 80)}%`;
    return {
      users: all(
        `SELECT u.id, u.name, u.email, u.role, u.plan_id, u.status, u.can_manage_users, u.can_manage_library, u.created_at, u.last_login_at, u.requested_plan,
           (SELECT COUNT(*) FROM generations g WHERE g.user_id = u.id AND g.created_at >= ? AND g.status <> 'failed')
           + (SELECT COUNT(*) FROM reviews r WHERE r.user_id = u.id AND r.created_at >= ? AND r.status <> 'failed') AS used
         FROM users u WHERE (u.name LIKE ? OR u.email LIKE ?)
         ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.id DESC LIMIT 200`,
        monthStart(), monthStart(), q, q
      ),
    };
  });

  router.post('/api/admin/users', requireAdmin, async ({ user, body }) => {
    needUserAccess(user);
    const role = body.role === 'admin' ? 'admin' : 'user';
    if (role === 'admin' && user.role !== 'owner') fail(403, 'Only the main admin can add sub admins.');
    const name = text(body.name, 'Name', { max: 80 });
    const email = validEmail(body.email);
    const hash = await hashPassword(validPassword(body.password));
    const plan = one('SELECT id FROM plans WHERE id = ?', String(body.plan_id || 'free'))?.id || 'free';
    if (one('SELECT 1 FROM users WHERE email = ?', email)) fail(409, 'An account with this email already exists.');
    run(
      `INSERT INTO users (name, email, pass_hash, role, plan_id, can_manage_users, can_manage_library, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      name, email, hash, role, plan,
      role === 'admin' && body.can_manage_users ? 1 : 0,
      role === 'admin' && body.can_manage_library ? 1 : 0,
      now()
    );
    return { ok: true };
  });

  router.patch('/api/admin/users/:id', requireAdmin, async ({ user, params, body }) => {
    needUserAccess(user);
    const target = one('SELECT * FROM users WHERE id = ?', Number(params.id));
    if (!target) fail(404, 'User not found.');
    if (target.role === 'owner') fail(403, 'The main admin cannot be changed here.');
    if (target.role === 'admin' && user.role !== 'owner') fail(403, 'Only the main admin can change sub admins.');

    const next = {
      role: target.role, plan_id: target.plan_id, status: target.status,
      can_manage_users: target.can_manage_users, can_manage_library: target.can_manage_library, pass_hash: target.pass_hash,
    };
    if (body.role !== undefined) {
      if (user.role !== 'owner') fail(403, 'Only the main admin can change roles.');
      if (!['admin', 'user'].includes(body.role)) fail(400, 'Invalid role.');
      next.role = body.role;
    }
    if (body.plan_id !== undefined) {
      if (!one('SELECT 1 FROM plans WHERE id = ?', String(body.plan_id))) fail(400, 'Unknown plan.');
      next.plan_id = body.plan_id;
    }
    if (body.status !== undefined) {
      if (!['active', 'suspended'].includes(body.status)) fail(400, 'Invalid status.');
      next.status = body.status;
    }
    for (const flag of ['can_manage_users', 'can_manage_library']) {
      if (body[flag] === undefined) continue;
      if (user.role !== 'owner') fail(403, 'Only the main admin can change permissions.');
      next[flag] = body[flag] ? 1 : 0;
    }
    if (next.role === 'user') {
      next.can_manage_users = 0;
      next.can_manage_library = 0;
    }
    if (body.password !== undefined) next.pass_hash = await hashPassword(validPassword(body.password));
    const settled = body.plan_id !== undefined || body.clear_request || next.role !== 'user';

    run(
      `UPDATE users SET role = ?, plan_id = ?, status = ?, can_manage_users = ?, can_manage_library = ?, pass_hash = ?, requested_plan = ? WHERE id = ?`,
      next.role, next.plan_id, next.status, next.can_manage_users, next.can_manage_library, next.pass_hash,
      settled ? null : target.requested_plan, target.id
    );
    if (next.status === 'suspended' || body.password !== undefined) run('DELETE FROM sessions WHERE user_id = ?', target.id);
    return { ok: true };
  });

  router.patch('/api/admin/plans/:id', requireOwner, ({ params, body }) => {
    if (!one('SELECT 1 FROM plans WHERE id = ?', params.id)) fail(404, 'Plan not found.');
    run(
      `UPDATE plans SET name = ?, price_label = ?, price_usd_label = ?, tagline = ?, monthly_limit = ?, max_input_chars = ?, deep_research = ?, library_access = ?
       WHERE id = ?`,
      text(body.name, 'Plan name', { max: 40 }),
      text(body.price_label, 'Price in India', { max: 40 }),
      text(body.price_usd_label, 'Price elsewhere', { max: 40 }),
      String(body.tagline || '').trim().slice(0, 120),
      whole(body.monthly_limit, 'Monthly runs', 0, 1_000_000),
      whole(body.max_input_chars, 'Input length', 200, 40000),
      body.deep_research ? 1 : 0,
      body.library_access ? 1 : 0,
      params.id
    );
    return { ok: true };
  });
}
