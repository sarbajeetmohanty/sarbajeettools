// Reviews of posted videos: script, numbers and retention graph in, lessons out.
import { all, one, run, now } from '../db.js';
import { fail, text, rateLimit } from '../http.js';
import { requireUser, publicUser, isAdmin } from '../auth.js';
import { pumpReviews, rebuildPlaybook } from '../learning.js';

export const MAX_IMAGE_BYTES = 3_000_000;

const METRICS = {
  length_seconds: 'Video length',
  views: 'Views',
  average_watch_seconds: 'Average watch time',
  skip_rate: 'Skip rate',
  likes: 'Likes',
  shares: 'Shares',
  saves: 'Saves',
  follows: 'Follows',
};

function readMetrics(body) {
  const metrics = {};
  for (const [key, label] of Object.entries(METRICS)) {
    const raw = String(body[key] ?? '').replace(/[,\s]/g, '');
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1e11) fail(400, `${label} must be a number.`);
    if (key === 'skip_rate' && n > 100) fail(400, 'Skip rate is a percentage from 0 to 100.');
    metrics[key] = n;
  }
  return metrics;
}

/** Accepts a data address from the browser and checks that it really is an image. */
function readImage(value) {
  if (!value) return { image: null, type: null };
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(value));
  if (!match) fail(400, 'The graph must be a PNG, JPG or WebP picture.');
  const image = Buffer.from(match[2], 'base64');
  if (image.length > MAX_IMAGE_BYTES) fail(413, 'That picture is too large. Use one under 3 MB.');
  const head = image.subarray(0, 12).toString('latin1');
  const real = head.startsWith('\x89PNG') || head.startsWith('\xff\xd8\xff') || (head.startsWith('RIFF') && head.slice(8) === 'WEBP');
  if (!real) fail(400, 'That file is not a picture.');
  return { image, type: match[1] };
}

function findOwn(ctx) {
  const row = one('SELECT * FROM reviews WHERE id = ? AND user_id = ? AND deleted_at IS NULL', Number(ctx.params.id), ctx.user.id);
  if (!row) fail(404, 'Not found.');
  return row;
}

const parse = (s) => (s ? JSON.parse(s) : null);

export default function (router) {
  router.post('/api/reviews', requireUser, ({ user, body }) => {
    rateLimit(`review:${user.id}`, 20, 10 * 60_000);
    const me = publicUser(user);
    if (!isAdmin(user) && me.used >= me.plan.monthly_limit) {
      fail(402, `You have used all ${me.plan.monthly_limit} runs on the ${me.plan.name} plan this month.`);
    }
    const waiting = one(`SELECT COUNT(*) AS n FROM reviews WHERE user_id = ? AND status IN ('queued','running')`, user.id).n;
    if (waiting >= 3) fail(429, 'Let your current reviews finish first.');

    const script = text(body.script, 'Script', { min: 20, max: me.plan.max_input_chars });
    const title = (typeof body.title === 'string' && body.title.trim().slice(0, 90)) || script.split('\n')[0].slice(0, 90);
    const { image, type } = readImage(body.graph);
    const metrics = readMetrics(body);
    if (!image && !Object.keys(metrics).length) fail(400, 'Add the retention graph or at least one number.');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 600) : '';
    // Only admins can let the lessons guide everyone; a member's review stays their own.
    const visibility = isAdmin(user) && body.visibility === 'global' ? 'global' : 'private';

    const { lastInsertRowid } = run(
      `INSERT INTO reviews (user_id, title, script, platform, note, metrics, graph, graph_type, visibility, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id, title, script, String(body.platform || '').slice(0, 40), note, JSON.stringify(metrics), image, type, visibility, now()
    );
    pumpReviews();
    return { id: Number(lastInsertRowid) };
  });

  /** The list, the learned playbook and the figures behind it. */
  router.get('/api/reviews', requireUser, ({ user }) => {
    const rows = all(
      `SELECT id, title, status, metrics, analysis, platform, visibility, created_at FROM reviews
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 100`,
      user.id
    ).map((r) => {
      const a = parse(r.analysis);
      return {
        id: r.id, title: r.title, status: r.status, platform: r.platform, visibility: r.visibility, created_at: r.created_at,
        metrics: parse(r.metrics),
        summary: a && {
          score: a.overall_score, verdict: a.verdict, pattern: a.tags?.hook_pattern, format: a.tags?.format, topic: a.tags?.topic,
          threeSecond: a.retention?.readable ? a.retention.three_second_percent : null,
        },
      };
    });
    return { reviews: rows, playbook: parse(one('SELECT playbook FROM users WHERE id = ?', user.id).playbook) };
  });

  router.get('/api/reviews/:id', requireUser, (ctx) => {
    const r = findOwn(ctx);
    return {
      review: {
        id: r.id, title: r.title, script: r.script, platform: r.platform, note: r.note, status: r.status, error: r.error,
        visibility: r.visibility, created_at: r.created_at, metrics: parse(r.metrics), analysis: parse(r.analysis),
        hasGraph: !!r.graph,
      },
    };
  });

  router.get('/api/reviews/:id/graph', requireUser, (ctx) => {
    const r = findOwn(ctx);
    if (!r.graph) fail(404, 'No graph was saved.');
    ctx.res.writeHead(200, { 'content-type': r.graph_type, 'cache-control': 'private, no-store' });
    ctx.res.end(Buffer.from(r.graph));
  });

  // The content is erased; only the dated row stays, so the monthly count holds.
  router.del('/api/reviews/:id', requireUser, (ctx) => {
    const r = findOwn(ctx);
    if (r.status === 'running' || r.status === 'queued') fail(409, 'Wait for this review to finish.');
    run(
      `UPDATE reviews SET deleted_at = ?, title = '', script = '', note = '', metrics = '{}', graph = NULL, graph_type = NULL,
       analysis = NULL, error = NULL, visibility = 'private' WHERE id = ?`,
      now(), r.id
    );
    run('UPDATE users SET playbook = NULL WHERE id = ?', ctx.user.id);
    rebuildPlaybook(ctx.user.id);
    return { ok: true };
  });
}
