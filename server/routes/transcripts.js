// Reel transcripts. Everyone signed in can use them; each person sees only their own.
import { all, one, run } from '../db.js';
import { fail, rateLimit } from '../http.js';
import { requireUser } from '../auth.js';
import { enqueue, retry, reelLink, makeHinglish, cleanCues, shapeTranscript } from '../transcripts.js';

const MAX_LINKS = 40;
const KEEP = 300;

function mine(ctx) {
  const row = one('SELECT * FROM transcripts WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
  if (!row) fail(404, 'Transcript not found.');
  return row;
}

export default function (router) {
  router.get('/api/transcripts', requireUser, ({ user }) => ({
    transcripts: all('SELECT * FROM transcripts WHERE user_id = ? ORDER BY id DESC LIMIT ?', user.id, KEEP).map(shapeTranscript),
  }));

  router.post('/api/transcripts', requireUser, ({ user, body }) => {
    const raw = Array.isArray(body.urls) ? body.urls : String(body.urls || '').split(/[\s,]+/);
    const links = [...new Set(raw.map(reelLink).filter(Boolean))];
    if (!links.length) fail(400, 'Paste at least one Instagram reel link.');
    if (links.length > MAX_LINKS) fail(400, `Paste up to ${MAX_LINKS} links at a time.`);
    rateLimit(`transcribe:${user.id}`, 200, 60 * 60_000);
    const total = one('SELECT COUNT(*) AS n FROM transcripts WHERE user_id = ?', user.id).n;
    if (total + links.length > 1000) fail(409, 'You have 1,000 saved transcripts. Delete some first.');
    return enqueue(user.id, links);
  });

  router.post('/api/transcripts/:id/retry', requireUser, (ctx) => {
    const row = mine(ctx);
    if (row.status !== 'failed') fail(409, 'Only a failed transcript can be retried.');
    retry(row);
    return { ok: true };
  });

  router.post('/api/transcripts/:id/hinglish', requireUser, async (ctx) => {
    const row = mine(ctx);
    if (row.status !== 'done') fail(409, 'The transcript is not ready yet.');
    const cues = cleanCues(JSON.parse(row.segments || '[]'));
    if (!cues.length) fail(409, 'This transcript has no timings to convert.');
    rateLimit(`hinglish:${ctx.user.id}`, 120, 60 * 60_000);
    try {
      await makeHinglish(row, cues.map((c) => c.text));
    } catch (error) {
      fail(502, error.message);
    }
    return shapeTranscript(one('SELECT * FROM transcripts WHERE id = ?', row.id));
  });

  router.del('/api/transcripts/:id', requireUser, (ctx) => {
    const row = mine(ctx);
    run('DELETE FROM transcripts WHERE id = ?', row.id);
    return { ok: true };
  });

  router.del('/api/transcripts', requireUser, ({ user }) => {
    run(`DELETE FROM transcripts WHERE user_id = ? AND status IN ('done', 'failed')`, user.id);
    return { ok: true };
  });
}
