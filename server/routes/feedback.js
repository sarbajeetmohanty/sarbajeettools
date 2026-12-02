// Ratings and comments from people who really use the tool. The landing page shows only these.
import { db, all, one, run, now } from '../db.js';
import { fail, rateLimit } from '../http.js';
import { requireUser } from '../auth.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS site_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    shown INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

const firstName = (name) => String(name || 'A creator').trim().split(/\s+/)[0].slice(0, 20) || 'A creator';

export default function (router) {
  // Public: the average and the latest comments, first names only.
  router.get('/api/site-reviews', () => {
    const rows = all(
      `SELECT r.rating, r.message, r.updated_at, u.name FROM site_reviews r JOIN users u ON u.id = r.user_id
       WHERE r.shown = 1 ORDER BY r.updated_at DESC LIMIT 60`
    );
    const stats = one('SELECT COUNT(*) AS n, AVG(rating) AS avg FROM site_reviews WHERE shown = 1');
    return {
      count: stats.n,
      average: stats.n ? Math.round(stats.avg * 10) / 10 : 0,
      reviews: rows.filter((r) => r.message).slice(0, 12).map((r) => ({ rating: r.rating, message: r.message, name: firstName(r.name) })),
    };
  });

  router.get('/api/my-review', requireUser, ({ user }) => ({
    review: one('SELECT rating, message FROM site_reviews WHERE user_id = ?', user.id) || null,
  }));

  router.post('/api/my-review', requireUser, ({ user, body }) => {
    rateLimit(`feedback:${user.id}`, 20, 60 * 60_000);
    const rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, 'Choose 1 to 5 stars.');
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 400) : '';
    run(
      `INSERT INTO site_reviews (user_id, rating, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET rating = excluded.rating, message = excluded.message, updated_at = excluded.updated_at`,
      user.id, rating, message, now(), now()
    );
    return { ok: true };
  });

  router.del('/api/my-review', requireUser, ({ user }) => {
    run('DELETE FROM site_reviews WHERE user_id = ?', user.id);
    return { ok: true };
  });
}
