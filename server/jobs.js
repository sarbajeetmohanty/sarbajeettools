// Background work: reverse engineering saved hooks and running generations.
import { all, one, run, now } from './db.js';
import { generateJson, searchWeb } from './gemini.js';
import * as P from './prompts.js';
import { forPlatform } from './platforms.js';
import { guidanceFor, resumeReviews } from './learning.js';
import { youtubeUrl } from './links.js';
import { reelClip, reelPlatform, apifyReady } from './apify.js';

/** The creator profile saved on the account, or null when it is empty. */
/** Notes on what works: the team's shared ones, and the person's own. Newest first, kept short. */
function observationsFor(userId, platform) {
  const rows = all(`SELECT scope, body FROM observations WHERE (scope = 'global' OR user_id = ?) ${forPlatform(platform).sql} ORDER BY id DESC LIMIT 60`, userId, ...forPlatform(platform).args);
  if (!rows.length) return null;
  let budget = 6000;
  const take = (scope) => rows.filter((r) => r.scope === scope).map((r) => r.body.slice(0, 700)).filter((b) => (budget -= b.length) > 0);
  const mine = take('private');
  const shared = take('global');
  return { shared: shared.length ? shared : undefined, mine: mine.length ? mine : undefined };
}

function creatorFor(userId, platform) {
  const raw = one('SELECT creator FROM users WHERE id = ?', userId)?.creator;
  const c = raw ? JSON.parse(raw) : {};
  // Their own posted hooks, with real views, count as evidence too.
  const proven = all('SELECT hook, views FROM posts WHERE user_id = ? AND views > 0 ORDER BY views DESC LIMIT 5', userId);
  const filled = c.niche || c.audience || c.voice || c.avoid || c.best_hooks?.length;
  const notes = observationsFor(userId, platform);
  if (!filled && !proven.length && !notes) return null;
  return { ...c, proven_hooks: proven.length ? proven : undefined, observations: notes || undefined };
}

const BATCH = 4;
const ANALYSIS_WORKERS = 2;
const GENERATION_WORKERS = 3;
const MAX_ATTEMPTS = 3;

const plain = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const clamp = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const average = (scores) => {
  const values = Object.values(scores || {}).map(clamp);
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
};

/* ---------- Hook analysis ---------- */

let analysisRunning = 0;

function claimHooks() {
  const rows = all(`SELECT h.id, h.text, h.source_note, h.examples, h.attempts, h.views, f.name AS format_name FROM hooks h
     LEFT JOIN formats f ON f.id = h.format_id WHERE h.status = 'queued' ORDER BY h.attempts, h.id LIMIT ?`, BATCH);
  for (const r of rows) run(`UPDATE hooks SET status = 'analyzing', attempts = attempts + 1, updated_at = ? WHERE id = ?`, now(), r.id);
  return rows;
}

function requeue(id, message) {
  run(
    `UPDATE hooks SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'queued' END, error = ?, updated_at = ?
     WHERE id = ? AND status = 'analyzing'`,
    MAX_ATTEMPTS,
    message,
    now(),
    id
  );
}

async function analyseBatch(rows) {
  try {
    const { data } = await generateJson({
      system: P.analysisSystem,
      prompt: P.analysisPrompt(rows),
      schema: P.analysisSchema,
      temperature: 0.3,
    });
    const byId = new Map((data.items || []).map((item) => [item.id, item]));
    for (const row of rows) {
      const item = byId.get(row.id);
      if (!item?.template) {
        requeue(row.id, 'The analysis came back incomplete.');
        continue;
      }
      const { id, ...analysis } = item;
      // The template has to rebuild the saved hook. If it cannot, try once or twice more, then keep it.
      const first = row.examples ? JSON.parse(row.examples)[0].text : row.text;
      if (analysis.rebuilt && plain(analysis.rebuilt) !== plain(first) && row.attempts + 1 < MAX_ATTEMPTS) {
        requeue(row.id, 'The template did not rebuild the hook.');
        continue;
      }
      run(
        `UPDATE hooks SET status = 'ready', error = NULL, template = ?, category = ?, score = ?, analysis = ?, updated_at = ? WHERE id = ?`,
        analysis.template,
        analysis.category,
        average(analysis.scores),
        JSON.stringify(analysis),
        now(),
        row.id
      );
    }
  } catch (error) {
    console.error('[analysis]', error.message);
    for (const row of rows) requeue(row.id, error.message);
  }
}

export function pumpAnalysis() {
  while (analysisRunning < ANALYSIS_WORKERS) {
    const rows = claimHooks();
    if (!rows.length) return;
    analysisRunning += 1;
    analyseBatch(rows).finally(() => {
      analysisRunning -= 1;
      pumpAnalysis();
    });
  }
}

/* ---------- Watching reference reels ---------- */

const clips = new Map(); // hook id -> an uploaded clip, kept only until it has been watched
let videoRunning = 0;

export function queueVideo(id, clip) {
  if (clip) clips.set(id, clip);
  run(`UPDATE hooks SET video_status = 'queued', video_error = NULL WHERE id = ?`, id);
  pumpVideos();
}

async function watchVideo(row) {
  let clip = clips.get(row.id);
  try {
    const watch = youtubeUrl(row.reference_url);
    // Instagram reels are fetched through the reel service, then watched like an uploaded clip.
    if (!clip && !watch) clip = await reelClip(row.reference_url);
    if (!clip && !watch) throw new Error('Only YouTube and Instagram links can be watched. Upload a clip instead.');
    const { data } = await generateJson({
      system: P.videoSystem,
      prompt: P.videoPrompt({ hook: row.text }),
      schema: P.videoSchema,
      images: clip ? [{ mimeType: clip.mimeType, data: clip.data }] : [],
      files: !clip ? [{ fileUri: watch, mimeType: 'video/mp4' }] : [],
      temperature: 0.2,
      deadline: 240_000,
      attemptMs: 200_000,
    });
    if (!data.first_seconds) throw new Error('The reel could not be read.');
    run(`UPDATE hooks SET video = ?, video_status = 'done', video_error = NULL, updated_at = ? WHERE id = ?`, JSON.stringify(data), now(), row.id);
  } catch (error) {
    console.error('[video]', error.message);
    const readable = /^(Only YouTube|The reel|That link|Instagram reels|No reel service|Gemini is busy)/.test(error.message);
    run(`UPDATE hooks SET video_status = 'failed', video_error = ? WHERE id = ?`, readable ? error.message : 'The reel could not be watched this time. Try again, or upload a clip.', row.id);
  } finally {
    clips.delete(row.id);
  }
}

export function pumpVideos() {
  if (videoRunning >= 1) return;
  const row = one(`SELECT id, text, reference_url FROM hooks WHERE video_status = 'queued' ORDER BY id LIMIT 1`);
  if (!row) return;
  run(`UPDATE hooks SET video_status = 'analyzing' WHERE id = ?`, row.id);
  videoRunning += 1;
  watchVideo(row).finally(() => {
    videoRunning -= 1;
    pumpVideos();
  });
}

/* ---------- Generation ---------- */

let generationRunning = 0;

const stage = (id, value) => run('UPDATE generations SET stage = ? WHERE id = ?', value, id);

/** Real autocomplete searches around the topic (Google and YouTube). */
async function searchSignals(topic) {
  const seed = topic.replace(/\s+/g, ' ').trim().slice(0, 70);
  const queries = [seed, `why ${seed}`, `how to ${seed}`];
  const urls = queries.flatMap((q) =>
    ['', '&ds=yt'].map((ds) => `https://suggestqueries.google.com/complete/search?client=firefox&hl=en${ds}&q=${encodeURIComponent(q)}`)
  );
  const results = await Promise.allSettled(
    urls.map(async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      const data = await res.json();
      return data[1] || [];
    })
  );
  return [...new Set(results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])))].slice(0, 30);
}

/** Picks the templates sent to the writer: relevance and strength first, with some variety. */
function pickTemplates(isAdminUser, research, limit = 40, userId = 0, platform = '') {
  const rows = all(
    `SELECT id, text, template, category, score, analysis, views, video FROM hooks WHERE status = 'ready'
     ${isAdminUser ? '' : `AND visibility = 'global'`} ${forPlatform(platform).sql}`,
    ...forPlatform(platform).args
  );
  const words = new Set(
    [research.title, research.summary, ...(research.keywords || [])].join(' ').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []
  );
  // What each template made for this creator, from the posts they logged.
  const mine = new Map(
    userId
      ? all('SELECT template_id, AVG(views) AS v FROM posts WHERE user_id = ? AND template_id > 0 AND views > 0 GROUP BY template_id', userId).map((r) => [r.template_id, Math.round(r.v)])
      : []
  );
  const compact = rows.map((r) => {
    const a = JSON.parse(r.analysis);
    const video = r.video ? JSON.parse(r.video) : null;
    const haystack = `${(a.best_for || []).join(' ')} ${a.target_viewer} ${r.category}`.toLowerCase();
    const hits = [...words].filter((w) => haystack.includes(w)).length;
    return {
      rank: hits * 15 + r.score + Math.log10(r.views + 1) * 7 + Math.log10((mine.get(r.id) || 0) + 1) * 10,
      data: {
        id: r.id,
        template: r.template,
        keep_exact: a.keep_exact || [],
        length_words: a.length_words || undefined,
        placeholders: (a.placeholders || []).map((p) => ({ name: p.name, rules: String(p.rules || p.meaning || '').slice(0, 120) })),
        language: a.language,
        category: r.category,
        emotion: a.emotion,
        best_for: (a.best_for || []).slice(0, 4),
        why: String(a.why_it_worked).slice(0, 160),
        sample: r.text.slice(0, 160),
        strength: r.score,
        views: r.views || undefined,
        your_views: mine.get(r.id) || undefined,
        opening_visual: video?.readable ? String(video.first_seconds || '').slice(0, 140) : undefined,
        setup: video?.readable ? video.setup : undefined,
      },
    };
  });
  return { total: rows.length, list: compact.sort((a, b) => b.rank - a.rank).slice(0, limit).map((c) => c.data) };
}

/**
 * Understands the core of the topic and scores every candidate template against it, so the writer gets the
 * best fits first instead of a loose keyword match. If the model is unavailable, the keyword ranking stands.
 */
async function fitTemplates(templates, { input, research, creator, keep }) {
  if (!templates.list.length) return;
  try {
    const { data } = await generateJson({
      system: P.fitSystem,
      prompt: P.fitPrompt({ input, research, templates: templates.list, creator }),
      schema: P.fitSchema,
      temperature: 0.2,
      deadline: 60_000,
    });
    const fits = new Map((data.matches || []).map((m) => [Number(m.id), clamp(m.fit)]));
    if (!fits.size) return;
    const list = templates.list.map((t, i) => ({ ...t, fit: fits.get(t.id) ?? 30, order: i }));
    // Best fit first; the earlier keyword and proof ranking only breaks ties.
    list.sort((a, b) => b.fit - a.fit || a.order - b.order);
    const good = list.filter((t) => t.fit >= 35);
    templates.list = (good.length >= 8 ? good : list).slice(0, keep).map(({ order, ...t }) => t);
  } catch (err) {
    console.error('Template matching skipped:', err.message);
  }
}

/** The formats hooks may be modelled on: the chosen one, or the saved ones to pick the best fit from. */
function formatsForHooks(options, adminUser) {
  const visible = adminUser ? '' : `AND visibility = 'global'`;
  const where = forPlatform(options.platform);
  const chosen = Array.isArray(options.format_ids) ? options.format_ids.map(Number).filter(Boolean) : [];
  const rows = chosen.length > 1
    ? all(`SELECT * FROM formats WHERE id IN (${chosen.map(() => '?').join(',')}) ${visible} ORDER BY name COLLATE NOCASE`, ...chosen)
    : options.format === 'auto'
      ? all(`SELECT * FROM formats WHERE 1 = 1 ${visible} ${where.sql} ORDER BY updated_at DESC LIMIT 6`, ...where.args)
      : all(`SELECT * FROM formats WHERE id = ? ${visible}`, options.format_id || 0);
  // Real hooks saved for a format show the writer how that format really opens.
  return rows.map((f) => ({
    ...f,
    openers: all(
      `SELECT text, views FROM hooks WHERE format_id = ? AND status = 'ready' ${visible} ORDER BY views DESC, id DESC LIMIT 6`,
      f.id
    ),
  }));
}

/** True when the hook keeps the template's fixed wording. Only checked when both are in the same language. */
function followsTemplate(hook, template, language) {
  const same = String(template.language || '').toLowerCase().includes(String(language).toLowerCase())
    || String(language).toLowerCase().includes(String(template.language || '').toLowerCase());
  if (!template.language || !same) return true;
  const fixed = String(template.template).split(/\[[^\]]*\]|\{[^}]*\}/).map(plain).filter((s) => s.length > 1);
  if (!fixed.length) return true;
  const text = plain(hook);
  return fixed.filter((s) => text.includes(s)).length / fixed.length >= 0.75;
}

/**
 * A second reader scores every draft without seeing the writer's scores, rewrites the weak ones,
 * and marks down filler phrases. If it fails, the writer's own scores stand.
 */
async function editHooks(written, { options, research, creator, templates }) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const result = [...written];
  result.judged = false;
  if (written.length < 3) return result;
  try {
    const { data } = await generateJson({
      system: P.judgeSystem,
      prompt: P.judgePrompt({
        options, research, creator,
        candidates: written.map((h, i) => ({
          n: i + 1,
          hook: h.hook,
          source: h.source,
          keep_exact: h.source === 'bank' ? byId.get(h.template_id)?.keep_exact || [] : undefined,
          format: h.source === 'format' ? h.format_name : undefined,
        })),
      }),
      schema: P.judgeSchema,
      temperature: 0.3,
      deadline: 120_000,
    });
    const byN = new Map((data.hooks || []).map((j) => [j.n, j]));
    if (byN.size < written.length * 0.6) throw new Error('The editor skipped too many hooks.');
    written.forEach((h, i) => {
      const j = byN.get(i + 1);
      if (!j) return;
      let { hook, next_line: next } = h;
      let score = clamp(j.score);
      let edited = false;
      if (j.verdict === 'rewrite' && j.rewrite?.trim() && plain(j.rewrite) !== plain(h.hook)) {
        const template = h.source === 'bank' ? byId.get(h.template_id) : null;
        // A rewrite of a bank hook has to keep the template's wording, or the original stays.
        if (h.source !== 'bank' || (template && followsTemplate(j.rewrite, template, options.language))) {
          hook = j.rewrite.trim();
          next = j.next_line?.trim() || next;
          edited = true;
          score = Math.min(92, score + 8);
        }
      }
      if (P.BANNED.test(hook)) score = Math.max(0, score - 15);
      result[i] = { ...h, hook, next_line: next, judged_score: score, edited, weak_point: j.problem || '' };
    });
    result.judged = true;
  } catch (error) {
    console.error('[hook editor]', error.message);
  }
  return result;
}

/**
 * Turns what the model wrote into the final set: honest sources, the requested number from each,
 * the strongest first, and no near-duplicates.
 */
function chooseHooks(written, { templates, formats, quotas, total, language = 'English' }) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const plain = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const seen = new Set();
  const pool = [];
  for (const h of written) {
    if (!h.hook || seen.has(plain(h.hook))) continue;
    seen.add(plain(h.hook));
    let source = ['bank', 'format', 'creative'].includes(h.source) ? h.source : 'creative';
    const template = source === 'bank' ? byId.get(h.template_id) : null;
    const format = source === 'format' ? formats.find((f) => f.name.toLowerCase() === String(h.format_name).trim().toLowerCase()) : null;
    if ((source === 'bank' && !template) || (source === 'format' && !format)) source = 'creative';
    // A bank hook must still carry its template's fixed wording, or it is not honestly "from the bank".
    if (source === 'bank' && !followsTemplate(h.hook, template, language)) source = 'creative';
    pool.push({
      ...h,
      source,
      template_id: template ? template.id : 0,
      template_used: template ? template.template : h.template_used,
      category: template ? template.category : source === 'format' ? 'Format opening' : 'Original pattern',
      format_name: format ? format.name : '',
      score: Number.isFinite(h.judged_score) ? h.judged_score : average(h.scores),
    });
  }
  const byScore = (a, b) => b.score - a.score;
  const take = (source, count) => pool.filter((h) => h.source === source).sort(byScore).slice(0, count);
  const chosen = [...take('bank', quotas.bank), ...take('format', quotas.format), ...take('creative', quotas.creative)];
  // If one source fell short, the best of what is left fills the gap.
  if (chosen.length < total) chosen.push(...pool.filter((h) => !chosen.includes(h)).sort(byScore).slice(0, total - chosen.length));
  return chosen.sort(byScore).slice(0, total);
}

/**
 * Makes the rating honest. The editor's score is its judgement of the line. On top of that, real results move it:
 * how this person's own posts from the same template, format or source performed, and how many views the
 * reel behind the template got. With no results yet the rating stays the editor's score and says so.
 */
function applyHistory(hooks, userId, platform = '') {
  const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
  const median = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  };
  const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));
  // Only posts from the same platform count: what works on Reels need not work on Shorts.
  const posts = all(`SELECT source, template_id, format_name, views FROM posts WHERE user_id = ? AND views > 0 ${platform ? `AND (platform = ? OR platform = '')` : ''}`, userId, ...(platform ? [platform] : []));
  const library = all(`SELECT id, views FROM hooks WHERE views > 0 AND status = 'ready'`);
  const libraryViews = new Map(library.map((r) => [r.id, r.views]));
  const libraryMedian = median(library.map((r) => r.views));
  const own = mean(posts.map((p) => p.views));
  const evidence = (hook) => {
    const notes = [];
    let delta = 0;
    // 1. This person's own posts. Needs at least 3 measured posts overall and 2 in the group compared.
    if (posts.length >= 3) {
      const groups = [
        hook.template_id && { label: 'this template', rows: posts.filter((p) => p.template_id === hook.template_id) },
        hook.format_name && { label: `the ${hook.format_name} format`, rows: posts.filter((p) => p.format_name === hook.format_name) },
        { label: `${{ bank: 'hook bank', format: 'format', creative: 'creative' }[hook.source]} hooks`, rows: posts.filter((p) => p.source === hook.source) },
      ].filter(Boolean);
      const group = groups.find((g) => g.rows.length >= 2);
      if (group) {
        const avg = mean(group.rows.map((p) => p.views));
        const d = Math.round(Math.max(-10, Math.min(10, 6 * Math.log2(avg / own))));
        if (d) {
          delta += d;
          notes.push(`Your posts from ${group.label} average ${fmt(avg)} views, against ${fmt(own)} across all your posts.`);
        }
      }
    }
    // 2. The reel the template came from.
    const reelViews = hook.template_id ? libraryViews.get(hook.template_id) : 0;
    if (reelViews && library.length >= 3 && libraryMedian) {
      const d = Math.round(Math.max(-6, Math.min(6, 4 * Math.log2(reelViews / libraryMedian))));
      if (d) {
        delta += d;
        notes.push(`The reel behind its template got ${fmt(reelViews)} views, against a typical ${fmt(libraryMedian)} in the hook bank.`);
      }
    }
    return { delta, notes };
  };
  for (const h of hooks) {
    const { delta, notes } = evidence(h);
    h.editor_score = h.score;
    h.history_delta = delta;
    h.history_notes = notes;
    h.score_basis = notes.length ? 'editor and results' : 'editor';
    h.score = Math.max(0, Math.min(99, h.score + delta));
  }
  return hooks.sort((a, b) => b.score - a.score);
}

/** The formats a run may use: the chosen one, or the saved ones to pick the best from. */
function formatsFor(options, adminUser) {
  const visible = adminUser ? '' : `AND visibility = 'global'`;
  if (options.script === 'format') {
    const format = one(`SELECT * FROM formats WHERE id = ? ${visible}`, options.format_id);
    if (!format) throw new Error('The chosen format was removed.');
    return [format];
  }
  if (options.script === 'auto') {
    // Several chosen formats: the script uses the best fit among those, not every saved format.
    const chosen = Array.isArray(options.format_ids) ? options.format_ids.map(Number).filter(Boolean) : [];
    if (chosen.length > 1) return all(`SELECT * FROM formats WHERE id IN (${chosen.map(() => '?').join(',')}) ${visible} ORDER BY name COLLATE NOCASE`, ...chosen);
    return all(`SELECT * FROM formats WHERE 1 = 1 ${visible} ${forPlatform(options.platform).sql} ORDER BY updated_at DESC LIMIT 8`, ...forPlatform(options.platform).args);
  }
  return [];
}

async function generate(row) {
  const options = JSON.parse(row.options);
  const user = one('SELECT role FROM users WHERE id = ?', row.user_id);
  if (!user) return; // the account was deleted while this run waited
  const adminUser = user.role !== 'user';
  const meta = { deepResearch: !!options.deep, liveSearch: false, searchSignals: 0, sources: [], prompt_version: P.PROMPT_VERSION };
  const creator = creatorFor(row.user_id, options.platform);
  meta.creatorUsed = !!creator;

  stage(row.id, 'understanding');
  let signals = [];
  let web = null;
  if (options.deep) {
    const isTopic = options.inputType === 'topic';
    const seed = isTopic ? row.input : row.title;
    [signals, web] = await Promise.all([
      searchSignals(seed),
      searchWeb(
        `Research this video ${options.inputType} using web search. Report who cares about it, current conversations, common questions, myths and complaints. Be concise.\n\n<input>\n${row.input.slice(0, 6000)}\n</input>`
      ),
    ]);
    meta.searchSignals = signals.length;
    meta.signals = signals.slice(0, 18);
    if (web) {
      meta.liveSearch = true;
      meta.sources = web.sources;
    }
  }

  stage(row.id, 'researching');
  const research = (
    await generateJson({
      system: P.researchSystem,
      prompt: P.researchPrompt({ input: row.input, options, signals, web, creator }),
      schema: P.researchSchema,
      temperature: 0.6,
    })
  ).data;
  run('UPDATE generations SET research = ?, title = ? WHERE id = ?', JSON.stringify(research), research.title || row.title, row.id);

  const mix = options.mix || { total: 5, bank: 0, format: 0, creative: 5 };
  const total = mix.total;

  if (mix.bank) stage(row.id, 'matching');
  const templates = pickTemplates(adminUser, research, 60, row.user_id, options.platform);
  if (mix.bank) await fitTemplates(templates, { input: row.input, research, creator, keep: 40 });
  meta.libraryTemplates = templates.total;
  meta.templatesConsidered = mix.bank ? templates.list.length : 0;

  // What cannot be supplied (an empty bank, a removed format) becomes creative instead of being dropped.
  const hookFormats = mix.format ? formatsForHooks(options, adminUser) : [];
  const quotas = {
    bank: Math.min(mix.bank, templates.total),
    format: hookFormats.length ? mix.format : 0,
  };
  quotas.creative = total - quotas.bank - quotas.format;
  meta.requested = { bank: mix.bank, format: mix.format, creative: mix.creative };

  const guidance = guidanceFor(row.user_id);
  meta.learnedFrom = guidance?.reviews || 0;
  meta.sharedLessons = guidance?.shared.length || 0;

  // The writer drafts more than is needed; an editor then scores, rewrites and cuts.
  const ask = {
    bank: Math.min(Math.ceil(quotas.bank * 1.4), templates.total),
    format: Math.ceil(quotas.format * 1.4),
    creative: Math.ceil(quotas.creative * 1.4),
  };
  stage(row.id, 'writing');
  const { data, model } = await generateJson({
    system: P.hooksSystem,
    prompt: P.hooksPrompt({ input: row.input, options, research, templates: templates.list, formats: hookFormats, quotas, ask, guidance, creator }),
    schema: P.hooksSchema,
    temperature: 0.9,
  });

  stage(row.id, 'polishing');
  const candidates = await editHooks(data.hooks || [], { options, research, creator, templates: templates.list });
  meta.judge = { candidates: (data.hooks || []).length, judged: candidates.judged, edited: candidates.filter((h) => h.edited).length };
  const hooks = applyHistory(chooseHooks(candidates, { templates: templates.list, formats: hookFormats, quotas, total, language: options.language }), row.user_id, options.platform);
  if (!hooks.length) throw new Error('No hooks came back. Please try again.');
  meta.model = model;
  meta.mix = Object.fromEntries(['bank', 'format', 'creative'].map((k) => [k, hooks.filter((h) => h.source === k).length]));
  const results = { strategy: data.strategy, hooks };

  if (options.script && options.script !== 'none') {
    stage(row.id, 'scripting');
    const scriptOptions = { ...options, language: options.script_language || options.language };
    // The hooks are kept even if the script cannot be written.
    try {
      const formats = formatsFor(options, adminUser);
      const draft = (
        await generateJson({
          system: P.scriptSystem,
          prompt: P.scriptPrompt({ input: row.input, options: scriptOptions, research, hooks: hooks.slice(0, 5), formats, guidance, creator }),
          schema: P.scriptSchema,
          temperature: 0.8,
          best: true,
        })
      ).data;
      if (!draft.sections?.length) throw new Error('The script came back empty.');

      // A second, harsher read. If it fails or comes back thinner, the draft stands.
      let script = draft;
      try {
        const named = formats.find((f) => f.name.toLowerCase() === String(draft.format_chosen).trim().toLowerCase());
        const edited = (
          await generateJson({
            system: P.editSystem,
            prompt: P.editPrompt({
              options: scriptOptions, research, hooks: hooks.slice(0, 5), draft, creator,
              formatNotes: named ? `<format name="${named.name}">\nNotes: ${named.description || 'none'}\nExample:\n${named.example.slice(0, 6000)}\n</format>` : '',
            }),
            schema: P.scriptSchema,
            temperature: 0.5,
            deadline: 150_000,
            best: true,
          })
        ).data;
        if (edited.sections?.length >= Math.max(3, Math.floor(draft.sections.length * 0.6))) {
          const numbers = new Set((edited.openings || []).map((o) => o.hook_number));
          script = { ...edited, openings: [...(edited.openings || []), ...(draft.openings || []).filter((o) => !numbers.has(o.hook_number))] };
        }
      } catch (error) {
        console.error('[script edit]', error.message);
      }
      meta.scriptEdited = script !== draft;
      // Length is counted from the words, not guessed.
      const words = [hooks[0].hook, ...script.sections.map((x) => x.spoken), script.closing_line].join(' ').trim().split(/\s+/).length;
      script.length_seconds = Math.max(10, Math.round(words / 2.6));
      script.words = words;
      const used = formats.find((f) => f.name.toLowerCase() === String(script.format_chosen).trim().toLowerCase());
      // A bridge that only says the hook again is dropped.
      const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
      results.script = {
        ...script,
        openings: (script.openings || []).filter((o) => plain(o.bridge) !== plain(hooks[o.hook_number - 1]?.hook)),
        format: used?.name || script.format_chosen,
        format_id: used?.id || 0,
      };
    } catch (error) {
      console.error('[script]', error.message);
      results.scriptError = 'The script could not be written this time. Your hooks are ready, and you can run it again.';
    }
  }

  run(
    `UPDATE generations SET status = 'done', stage = 'done', results = ?, meta = ? WHERE id = ?`,
    JSON.stringify(results),
    JSON.stringify(meta),
    row.id
  );
}

export function pumpGenerations() {
  while (generationRunning < GENERATION_WORKERS) {
    const row = one(`SELECT * FROM generations WHERE status = 'queued' ORDER BY id LIMIT 1`);
    if (!row) return;
    run(`UPDATE generations SET status = 'running' WHERE id = ?`, row.id);
    generationRunning += 1;
    generate(row)
      .catch((error) => {
        console.error('[generation]', error.message);
        // Only messages written for people are shown; anything else stays in the server log.
        const readable = /^(Gemini is busy|No Gemini API key|No hooks came back)/.test(error.message);
        const message = readable ? error.message : 'Something went wrong while writing your hooks. Please try again.';
        run(`UPDATE generations SET status = 'failed', error = ? WHERE id = ?`, message, row.id);
      })
      .finally(() => {
        generationRunning -= 1;
        pumpGenerations();
      });
  }
}

/** Picks up work left over from a restart. */
export function resumeJobs() {
  run(`UPDATE hooks SET status = 'queued', attempts = 0 WHERE status = 'analyzing'`);
  run(`UPDATE generations SET status = 'failed', error = 'The server restarted. Please run it again.' WHERE status = 'running'`);
  run(`UPDATE hooks SET video_status = 'failed', video_error = 'Stopped by a restart. Try again.' WHERE video_status IN ('queued', 'analyzing')`);
  pumpAnalysis();
  pumpGenerations();
  resumeReviews();
}
