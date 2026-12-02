// Hooks the person actually posted, with the views they got. This is what the tool learns from.
import { db, all, one, run, now } from '../db.js';
import { fail, text, rateLimit } from '../http.js';
import { requireUser } from '../auth.js';
import { videoLink, parseViews } from '../links.js';

const shape = (p) => ({
  id: p.id, hook: p.hook, source: p.source, format_name: p.format_name, views: p.views, posted_url: p.posted_url,
  note: p.note, platform: p.platform, generation_id: p.generation_id, created_at: p.created_at,
});

function readViews(value) {
  const views = parseViews(value);
  if (String(value ?? '').trim() && !views) fail(400, 'Enter views like 1.2M, 850k or 120000.');
  return views;
}

function findPost(ctx) {
  const post = one('SELECT * FROM posts WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
  if (!post) fail(404, 'Post not found.');
  return post;
}

export default function (router) {
  router.get('/api/posts', requireUser, ({ user }) => {
    const posts = all('SELECT * FROM posts WHERE user_id = ? ORDER BY id DESC LIMIT 500', user.id);
    const groups = {};
    for (const p of posts) {
      const g = (groups[p.source] ||= { posts: 0, measured: 0, views: 0 });
      g.posts += 1;
      if (p.views > 0) {
        g.measured += 1;
        g.views += p.views;
      }
    }
    return {
      posts: posts.map(shape),
      stats: Object.entries(groups).map(([source, g]) => ({
        source, posts: g.posts, measured: g.measured, average: g.measured ? Math.round(g.views / g.measured) : 0,
      })),
      total_views: posts.reduce((a, p) => a + p.views, 0),
      best: posts.filter((p) => p.views > 0).sort((a, b) => b.views - a.views).slice(0, 3).map(shape),
    };
  });

  router.post('/api/posts', requireUser, ({ user, body }) => {
    rateLimit(`posts:${user.id}`, 120, 60 * 60_000);
    let hook = '';
    let source = 'own';
    let templateId = 0;
    let formatName = '';
    let platform = typeof body.platform === 'string' ? body.platform.slice(0, 40) : '';
    let generationId = null;
    if (body.generation_id) {
      // The hook, its source and its template are read from the saved run, never taken from the request.
      const g = one('SELECT id, results, options FROM generations WHERE id = ? AND user_id = ? AND deleted_at IS NULL', Number(body.generation_id), user.id);
      if (!g) fail(404, 'Run not found.');
      const h = (JSON.parse(g.results || '{}').hooks || [])[Number(body.hook_index)];
      if (!h) fail(400, 'Choose a hook from the run.');
      hook = h.hook;
      source = ['bank', 'format', 'creative'].includes(h.source) ? h.source : 'creative';
      templateId = Number(h.template_id) || 0;
      formatName = h.format_name || '';
      platform = JSON.parse(g.options || '{}').platform || '';
      generationId = g.id;
      if (one('SELECT 1 FROM posts WHERE user_id = ? AND generation_id = ? AND hook = ?', user.id, g.id, hook)) fail(409, 'You already track this hook.');
    } else {
      hook = text(body.hook, 'Hook', { max: 300 });
    }
    const views = readViews(body.views);
    const postedUrl = videoLink(body.posted_url);
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const { lastInsertRowid } = run(
      `INSERT INTO posts (user_id, generation_id, hook, source, template_id, format_name, platform, views, posted_url, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id, generationId, hook, source, templateId, formatName, platform, views, postedUrl, note, now(), now()
    );
    return { id: Number(lastInsertRowid) };
  });

  router.patch('/api/posts/:id', requireUser, (ctx) => {
    const post = findPost(ctx);
    const views = ctx.body.views !== undefined ? readViews(ctx.body.views) : post.views;
    const url = ctx.body.posted_url !== undefined ? videoLink(ctx.body.posted_url) : post.posted_url;
    const note = ctx.body.note !== undefined ? String(ctx.body.note).trim().slice(0, 300) : post.note;
    run('UPDATE posts SET views = ?, posted_url = ?, note = ?, updated_at = ? WHERE id = ?', views, url, note, now(), post.id);
    return { ok: true };
  });

  router.del('/api/posts/:id', requireUser, (ctx) => {
    run('DELETE FROM posts WHERE id = ?', findPost(ctx).id);
    return { ok: true };
  });
}
