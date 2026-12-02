import { db, all, one, run, now } from '../db.js';
import { fail, text } from '../http.js';
import { requireUser, requireAdmin, publicUser, isAdmin } from '../auth.js';
import { pumpAnalysis, queueVideo } from '../jobs.js';
import { apifyReady, reelPlatform } from '../apify.js';
import { videoLink, parseHookLines, parseViews, youtubeUrl } from '../links.js';

import { cleanScope } from '../platforms.js';
const MAX_PER_REQUEST = 1000;

const normalise = (s) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/** A link the reel can be fetched from: YouTube directly, Instagram through the reel service. */
const canWatch = (link) => !!youtubeUrl(link) || (apifyReady() && !!reelPlatform(link));

/** SQL that matches the saved links which can be watched. */
const watchLinks = () =>
  [`reference_url LIKE '%youtube.com/%'`, `reference_url LIKE '%youtu.be/%'`, ...(apifyReady() ? [`reference_url LIKE '%instagram.com/%'`] : [])].join(' OR ');

const canEdit = (user, hook) => hook.created_by === user.id || publicUser(user).permissions.manageLibrary;

function findHook(ctx) {
  const hook = one(
    `SELECT h.*, f.name AS format_name, f.visibility AS format_vis FROM hooks h LEFT JOIN formats f ON f.id = h.format_id WHERE h.id = ?`,
    Number(ctx.params.id)
  );
  if (!hook) fail(404, 'Hook not found.');
  return hook;
}

export default function (router) {
  router.get('/api/hooks', requireUser, ({ user, query }) => {
    const admin = isAdmin(user);
    if (!publicUser(user).permissions.browseLibrary) fail(403, 'Your plan does not include the template library.');

    const where = [];
    const args = [];
    if (!admin) where.push(`h.visibility = 'global'`, `h.status = 'ready'`);
    if (admin && ['global', 'admin'].includes(query.get('visibility'))) {
      where.push('h.visibility = ?');
      args.push(query.get('visibility'));
    }
    if (query.get('category')) {
      where.push('h.category = ?');
      args.push(query.get('category'));
    }
    const q = (query.get('q') || '').trim().slice(0, 80);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      where.push(admin ? `(h.text LIKE ? ESCAPE '\\' OR h.examples LIKE ? ESCAPE '\\' OR h.template LIKE ? ESCAPE '\\')` : `h.template LIKE ? ESCAPE '\\'`);
      args.push(...(admin ? [like, like, like] : [like]));
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const page = Math.max(1, Number(query.get('page')) || 1);
    const size = 24;
    const total = one(`SELECT COUNT(*) AS n FROM hooks h ${clause}`, ...args).n;
    const rows = all(
      `SELECT h.*, u.name AS author, f.name AS format_name, f.visibility AS format_vis FROM hooks h
       LEFT JOIN users u ON u.id = h.created_by LEFT JOIN formats f ON f.id = h.format_id ${clause}
       ORDER BY h.id DESC LIMIT ? OFFSET ?`,
      ...args,
      size,
      (page - 1) * size
    );

    const counts = admin
      ? {
          ...Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM hooks GROUP BY status').map((r) => [r.status, r.n])),
          watchable: one(`SELECT COUNT(*) AS n FROM hooks WHERE status = 'ready' AND video_status IN ('', 'failed') AND (${watchLinks()})`).n,
        }
      : null;
    const categories = all(
      `SELECT category, COUNT(*) AS n FROM hooks WHERE status = 'ready' ${admin ? '' : `AND visibility = 'global'`}
       GROUP BY category ORDER BY n DESC LIMIT 30`
    );

    return {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / size)),
      counts,
      categories,
      hooks: rows.map((h) =>
        admin
          ? {
              id: h.id, text: h.text, template: h.template, category: h.category, score: h.score, status: h.status,
              error: h.error, visibility: h.visibility, author: h.author, source_note: h.source_note,
              created_at: h.created_at, reference_url: h.reference_url, canEdit: canEdit(user, h),
              examples: h.examples ? JSON.parse(h.examples).length : 0,
              views: h.views, format_id: h.format_id, format_name: h.format_name || '',
            }
          : {
              id: h.id, template: h.template, category: h.category, score: h.score, reference_url: h.reference_url,
              views: h.views, format_name: h.format_vis === 'global' ? h.format_name : '',
            }
      ),
    };
  });

  router.get('/api/hooks/:id', requireUser, (ctx) => {
    const { user } = ctx;
    if (!publicUser(user).permissions.browseLibrary) fail(403, 'Your plan does not include the template library.');
    const h = findHook(ctx);
    const analysis = h.analysis ? JSON.parse(h.analysis) : null;
    if (isAdmin(user)) {
      return { hook: { ...h, analysis, examples: h.examples ? JSON.parse(h.examples) : [], video: h.video ? JSON.parse(h.video) : null, can_watch: canWatch(h.reference_url), text_key: undefined, canEdit: canEdit(user, h) } };
    }
    if (h.visibility !== 'global' || h.status !== 'ready') fail(404, 'Hook not found.');
    // End users learn the template; the original saved hook stays with the admins.
    const { template, placeholders, keep_exact, why_it_worked, psychology, emotion, best_for, examples, avoid_when } = analysis;
    return {
      hook: {
        id: h.id, template: h.template, category: h.category, score: h.score, reference_url: h.reference_url,
        views: h.views, format_name: h.format_vis === 'global' ? h.format_name : '',
        video: h.video ? JSON.parse(h.video) : null,
        analysis: { template, placeholders, keep_exact, why_it_worked, psychology, emotion, best_for, examples, avoid_when },
      },
    };
  });

  router.post('/api/hooks', requireAdmin, ({ user, body }) => {
    const visibility = body.visibility;
    if (!['global', 'admin'].includes(visibility)) fail(400, 'Choose who these hooks are for.');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const platform = cleanScope(body.platform);
    const lines = parseHookLines(body.text);
    if (!lines.length) fail(400, 'Paste at least one hook.');
    if (lines.length > MAX_PER_REQUEST) fail(400, `Save up to ${MAX_PER_REQUEST} hooks at a time.`);
    // Check every link first, so a bad one does not leave half a batch saved.
    const shared = videoLink(body.reference_url);
    for (const line of lines) line.link = videoLink(line.link) || (lines.length === 1 ? shared : '');
    if (shared && lines.length > 1) for (const line of lines) line.link ||= shared;

    const sharedViews = parseViews(body.views);
    const formatId = body.format_id ? Number(body.format_id) : null;
    if (formatId && !one('SELECT 1 FROM formats WHERE id = ?', formatId)) fail(400, 'Choose a format from the list.');
    for (const line of lines) line.views ||= sharedViews;

    // Several hooks with one structure become one library entry, studied together for a better template.
    if (body.mode === 'together' && lines.length > 1) {
      const seen = new Set();
      const examples = [];
      for (const { text: line, link, views } of lines) {
        const key = normalise(line);
        if (key.length < 3 || line.length > 600 || seen.has(key)) continue;
        seen.add(key);
        examples.push({ text: line, link: link || '', views: views || 0 });
      }
      if (examples.length > 1) {
        const key = [...seen].sort().join(' | ');
        const first = examples.find((e) => e.link)?.link || '';
        const counted = examples.filter((e) => e.views);
        const average = counted.length ? Math.round(counted.reduce((a, e) => a + e.views, 0) / counted.length) : 0;
        const { changes } = db
          .prepare(
            `INSERT OR IGNORE INTO hooks (text, text_key, visibility, source_note, reference_url, examples, views, format_id, platform, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(examples[0].text, key, visibility, note, first, JSON.stringify(examples), average, formatId, platform, user.id, now(), now());
        pumpAnalysis();
        return { added: Number(changes), duplicates: changes ? 0 : 1, skipped: lines.length - examples.length, linked: 0, grouped: examples.length };
      }
    }

    const insert = db.prepare(
      `INSERT OR IGNORE INTO hooks (text, text_key, visibility, source_note, reference_url, views, format_id, platform, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    // A hook saved earlier can receive a video, its views or its format by pasting it again.
    const addDetails = db.prepare(
      `UPDATE hooks SET reference_url = CASE WHEN reference_url = '' THEN ? ELSE reference_url END,
         views = CASE WHEN views = 0 THEN ? ELSE views END, format_id = COALESCE(format_id, ?), updated_at = ?
       WHERE text_key = ?`
    );
    let added = 0;
    let duplicates = 0;
    let skipped = 0;
    let linked = 0;
    db.exec('BEGIN');
    try {
      for (const { text: line, link, views } of lines) {
        const key = normalise(line);
        if (key.length < 3 || line.length > 600) {
          skipped += 1;
          continue;
        }
        const { changes } = insert.run(line, key, visibility, note, link, views || 0, formatId, platform, user.id, now(), now());
        if (changes) added += 1;
        else if ((link || views || formatId) && addDetails.run(link, views || 0, formatId, now(), key).changes) linked += 1;
        else duplicates += 1;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    pumpAnalysis();
    return { added, duplicates, skipped, linked };
  });

  router.patch('/api/hooks/:id', requireAdmin, (ctx) => {
    const h = findHook(ctx);
    if (!canEdit(ctx.user, h)) fail(403, 'You can only change hooks you saved.');
    const { visibility, template, reference_url: reference } = ctx.body;
    if (ctx.body.views !== undefined) {
      const views = parseViews(ctx.body.views);
      if (String(ctx.body.views).trim() && !views) fail(400, 'Enter views like 1.2M, 850k or 120000.');
      run('UPDATE hooks SET views = ?, updated_at = ? WHERE id = ?', views, now(), h.id);
    }
    if (ctx.body.format_id !== undefined) {
      const formatId = ctx.body.format_id ? Number(ctx.body.format_id) : null;
      if (formatId && !one('SELECT 1 FROM formats WHERE id = ?', formatId)) fail(400, 'Choose a format from the list.');
      run('UPDATE hooks SET format_id = ?, updated_at = ? WHERE id = ?', formatId, now(), h.id);
    }
    if (reference !== undefined) {
      run('UPDATE hooks SET reference_url = ?, updated_at = ? WHERE id = ?', videoLink(reference), now(), h.id);
    }
    if (ctx.body.platform !== undefined) {
      run('UPDATE hooks SET platform = ?, updated_at = ? WHERE id = ?', cleanScope(ctx.body.platform), now(), h.id);
    }
    if (visibility !== undefined) {
      if (!['global', 'admin'].includes(visibility)) fail(400, 'Invalid visibility.');
      run('UPDATE hooks SET visibility = ?, updated_at = ? WHERE id = ?', visibility, now(), h.id);
    }
    if (template !== undefined) {
      if (h.status !== 'ready') fail(409, 'This hook is not analysed yet.');
      const next = text(template, 'Template', { max: 800 });
      const analysis = { ...JSON.parse(h.analysis), template: next };
      run('UPDATE hooks SET template = ?, analysis = ?, updated_at = ? WHERE id = ?', next, JSON.stringify(analysis), now(), h.id);
    }
    return { ok: true };
  });

  // Watching the reference reel: a YouTube link is read directly, anything else needs an uploaded clip.
  router.post('/api/hooks/:id/watch', requireAdmin, (ctx) => {
    const h = findHook(ctx);
    if (!canEdit(ctx.user, h)) fail(403, 'You can only change hooks you saved.');
    if (['queued', 'analyzing'].includes(h.video_status)) fail(409, 'This reel is being watched right now.');
    if (!canWatch(h.reference_url)) fail(400, apifyReady() ? 'Add a YouTube or Instagram link first, or upload a clip.' : 'Only YouTube links can be watched directly. Upload a clip of the reel instead.');
    queueVideo(h.id);
    return { ok: true };
  });

  router.post('/api/hooks/:id/clip', requireAdmin, (ctx) => {
    const h = findHook(ctx);
    if (!canEdit(ctx.user, h)) fail(403, 'You can only change hooks you saved.');
    if (['queued', 'analyzing'].includes(h.video_status)) fail(409, 'This reel is being watched right now.');
    const mime = String(ctx.body.mime || '').toLowerCase();
    if (!['video/mp4', 'video/quicktime', 'video/webm'].includes(mime)) fail(400, 'Upload an MP4, MOV or WebM clip.');
    const data = typeof ctx.body.data === 'string' ? ctx.body.data : '';
    if (!data || data.length > 19_000_000) fail(400, 'The clip is too large. Keep it under 14 MB, or trim it to the first 15 seconds.');
    const bytes = Buffer.from(data.slice(0, 64), 'base64');
    const looksRight = mime === 'video/webm' ? bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) : bytes.subarray(4, 8).toString() === 'ftyp';
    if (!looksRight) fail(400, 'That file is not a valid video.');
    queueVideo(h.id, { mimeType: mime, data });
    return { ok: true };
  });

  router.post('/api/hooks-watch', requireAdmin, ({ user }) => {
    const mine = publicUser(user).permissions.manageLibrary ? '' : 'AND created_by = ?';
    const rows = all(
      `SELECT id FROM hooks WHERE status = 'ready' AND video_status IN ('', 'failed')
       AND (${watchLinks()}) ${mine} ORDER BY id LIMIT 20`,
      ...(mine ? [user.id] : [])
    );
    rows.forEach((r) => queueVideo(r.id));
    return { queued: rows.length };
  });

  router.post('/api/hooks/:id/reanalyse', requireAdmin, (ctx) => {
    const h = findHook(ctx);
    if (!canEdit(ctx.user, h)) fail(403, 'You can only change hooks you saved.');
    if (h.status === 'analyzing') fail(409, 'This hook is being analysed right now.');
    run(`UPDATE hooks SET status = 'queued', attempts = 0, error = NULL WHERE id = ?`, h.id);
    pumpAnalysis();
    return { ok: true };
  });

  router.post('/api/hooks-retry-failed', requireAdmin, ({ user }) => {
    const mine = publicUser(user).permissions.manageLibrary ? '' : 'AND created_by = ?';
    const args = mine ? [user.id] : [];
    const { changes } = run(`UPDATE hooks SET status = 'queued', attempts = 0, error = NULL WHERE status = 'failed' ${mine}`, ...args);
    pumpAnalysis();
    return { retried: Number(changes) };
  });

  router.del('/api/hooks/:id', requireAdmin, (ctx) => {
    const h = findHook(ctx);
    if (!canEdit(ctx.user, h)) fail(403, 'You can only delete hooks you saved.');
    run('DELETE FROM hooks WHERE id = ?', h.id);
    return { ok: true };
  });
}
