// The learning loop: analyse posted videos, keep a playbook, feed it into new writing.
import { all, one, run } from './db.js';
import { generateJson } from './gemini.js';
import * as P from './prompts.js';

const WORKERS = 2;
let running = 0;

const parse = (s) => (s ? JSON.parse(s) : null);

/** Lessons from a person's finished reviews, newest first. */
function lessonsFor(userId, limit = 40) {
  return all(
    `SELECT title, metrics, analysis FROM reviews
     WHERE user_id = ? AND status = 'done' AND deleted_at IS NULL ORDER BY id DESC LIMIT 25`,
    userId
  )
    .flatMap((r) => {
      const a = parse(r.analysis);
      return (a.lessons || []).map((l) => ({
        video: r.title, area: l.area, lesson: l.lesson, evidence: l.evidence,
        hook_pattern: a.tags?.hook_pattern, format: a.tags?.format, score: a.overall_score,
        three_second_percent: a.retention?.readable ? a.retention.three_second_percent : undefined,
        metrics: parse(r.metrics),
      }));
    })
    .slice(0, limit);
}

export async function rebuildPlaybook(userId) {
  const lessons = lessonsFor(userId);
  if (!lessons.length) return run('UPDATE users SET playbook = NULL WHERE id = ?', userId);
  try {
    const { data } = await generateJson({
      system: P.playbookSystem,
      prompt: P.playbookPrompt(lessons),
      schema: P.playbookSchema,
      temperature: 0.4,
    });
    const reviews = one(`SELECT COUNT(*) AS n FROM reviews WHERE user_id = ? AND status = 'done' AND deleted_at IS NULL`, userId).n;
    if (reviews) run('UPDATE users SET playbook = ? WHERE id = ?', JSON.stringify({ ...data, reviews }), userId);
  } catch (error) {
    console.error('[playbook]', error.message);
  }
  return null;
}

/** What new writing should know: the person's own playbook, plus lessons the admins shared with everyone. */
export function guidanceFor(userId) {
  const playbook = parse(one('SELECT playbook FROM users WHERE id = ?', userId)?.playbook);
  const shared = all(
    `SELECT analysis FROM reviews WHERE visibility = 'global' AND status = 'done' AND deleted_at IS NULL AND user_id <> ?
     ORDER BY id DESC LIMIT 12`,
    userId
  )
    .flatMap((r) => (parse(r.analysis).lessons || []).map((l) => `${l.area}: ${l.lesson}`))
    .slice(0, 20);
  if (!playbook && !shared.length) return null;
  return {
    reviews: playbook?.reviews || 0,
    creator: playbook && { working: playbook.working, avoid: playbook.not_working, rules: playbook.rules },
    shared,
  };
}

async function review(row) {
  const { data } = await generateJson({
    system: P.reviewSystem,
    prompt: P.reviewPrompt({ ...row, metrics: parse(row.metrics) }),
    images: row.graph ? [{ mimeType: row.graph_type, data: Buffer.from(row.graph).toString('base64') }] : [],
    schema: P.reviewSchema,
    temperature: 0.3,
  });
  if (!data.verdict) throw new Error('The review came back empty.');
  // Some models score out of 10 despite the instruction; bring those onto the 0 to 100 scale.
  const scored = [data, data.hook, data.script].filter(Boolean);
  const read = (o) => Number(o === data ? o.overall_score : o.score) || 0;
  const factor = scored.every((o) => read(o) <= 10) ? 10 : 1;
  data.overall_score = Math.min(100, Math.round((Number(data.overall_score) || 0) * factor));
  for (const part of [data.hook, data.script]) if (part) part.score = Math.min(100, Math.round((Number(part.score) || 0) * factor));
  if (!row.graph) data.retention = { readable: false, points: [], three_second_percent: 0, end_percent: 0 };
  // Without a readable graph there are no measured times or losses, only likely weak spots.
  if (!data.retention?.readable) {
    data.drops = (data.drops || []).map((d) => ({ ...d, second: null, percent_lost: null }));
    data.retention = { readable: false, points: [], three_second_percent: 0, end_percent: 0 };
  }
  run(`UPDATE reviews SET status = 'done', analysis = ? WHERE id = ?`, JSON.stringify(data), row.id);
  await rebuildPlaybook(row.user_id);
}

export function pumpReviews() {
  while (running < WORKERS) {
    const row = one(`SELECT * FROM reviews WHERE status = 'queued' ORDER BY id LIMIT 1`);
    if (!row) return;
    run(`UPDATE reviews SET status = 'running' WHERE id = ?`, row.id);
    running += 1;
    review(row)
      .catch((error) => {
        console.error('[review]', error.message);
        const readable = /^(Gemini is busy|No Gemini API key)/.test(error.message);
        run(
          `UPDATE reviews SET status = 'failed', error = ? WHERE id = ?`,
          readable ? error.message : 'Something went wrong while reviewing this video. Please try again.',
          row.id
        );
      })
      .finally(() => {
        running -= 1;
        pumpReviews();
      });
  }
}

export function resumeReviews() {
  run(`UPDATE reviews SET status = 'failed', error = 'The server restarted. Please run it again.' WHERE status = 'running'`);
  pumpReviews();
}
