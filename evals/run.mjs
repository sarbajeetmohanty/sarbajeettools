// Runs the fixed topics through a running copy of the app and reports how the hooks look.
// Always use a test copy (a separate DATA_DIR), never the live site.
//
//   EVAL_BASE=http://localhost:4611 EVAL_EMAIL=... EVAL_PASSWORD=... node evals/run.mjs [--limit 6] [--bank 5] [--only 1,2,3]
//
// Each run is saved in evals/results/. The summary is compared with the previous run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BANNED } from '../server/prompts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
const base = process.env.EVAL_BASE || 'http://localhost:4611';
const topics = JSON.parse(fs.readFileSync(path.join(here, 'topics.json'), 'utf8'));
const only = args.only ? new Set(args.only.split(',').map(Number)) : null;
const chosen = topics.filter((t) => !only || only.has(t.id)).slice(0, Number(args.limit) || topics.length);
const bank = Number(args.bank ?? 0);

let cookie = '';
async function api(url, method = 'GET', body) {
  const res = await fetch(base + url, {
    method,
    headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json', 'x-requested-with': 'app' }) },
    body: body && JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const login = await api('/api/login', 'POST', { email: process.env.EVAL_EMAIL, password: process.env.EVAL_PASSWORD });
if (login.status !== 200) throw new Error('Could not sign in. Set EVAL_EMAIL and EVAL_PASSWORD for the test copy.');

const rows = [];
for (const topic of chosen) {
  const started = Date.now();
  const start = await api('/api/generations', 'POST', {
    input: topic.input, language: topic.language, goal: 'Followers', tone: 'Natural', platform: 'Instagram Reels', bank, format: 'none',
  });
  if (start.status !== 200) { console.log(`#${topic.id} could not start: ${start.data?.error}`); continue; }
  let g;
  for (;;) {
    g = (await api(`/api/generations/${start.data.id}`)).data.generation;
    if (['done', 'failed'].includes(g.status) || Date.now() - started > 420_000) break;
    await sleep(4000);
  }
  const hooks = g.results?.hooks || [];
  const openings = hooks.map((h) => plain(h.hook).split(' ').slice(0, 3).join(' '));
  const row = {
    id: topic.id, niche: topic.niche, language: topic.language, status: g.status, seconds: Math.round((Date.now() - started) / 1000),
    hooks: hooks.length,
    avg_score: Math.round(mean(hooks.map((h) => h.score))),
    top_score: Math.max(0, ...hooks.map((h) => h.score)),
    avg_words: Number(mean(hooks.map((h) => plain(h.hook).split(' ').length)).toFixed(1)),
    long_hooks: hooks.filter((h) => plain(h.hook).split(' ').length > 18).length,
    banned: hooks.filter((h) => BANNED.test(h.hook)).length,
    repeated_openings: openings.length - new Set(openings).size,
    sharpened: hooks.filter((h) => h.edited).length,
    judged: !!g.meta?.judge?.judged,
    prompt_version: g.meta?.prompt_version || 'unknown',
    sample: hooks.slice(0, 3).map((h) => h.hook),
  };
  rows.push(row);
  console.log(`#${row.id} ${row.language.padEnd(8)} ${row.status} ${row.seconds}s hooks=${row.hooks} avg=${row.avg_score} banned=${row.banned} repeats=${row.repeated_openings} sharpened=${row.sharpened}`);
}

const summary = {
  prompt_version: rows[0]?.prompt_version || 'unknown',
  ran_at: new Date().toISOString(),
  topics: rows.length,
  finished: rows.filter((r) => r.status === 'done').length,
  judged: rows.filter((r) => r.judged).length,
  avg_score: Math.round(mean(rows.map((r) => r.avg_score))),
  avg_words: Number(mean(rows.map((r) => r.avg_words)).toFixed(1)),
  banned_total: rows.reduce((a, r) => a + r.banned, 0),
  repeated_openings_total: rows.reduce((a, r) => a + r.repeated_openings, 0),
  long_hooks_total: rows.reduce((a, r) => a + r.long_hooks, 0),
  avg_seconds: Math.round(mean(rows.map((r) => r.seconds))),
};

const dir = path.join(here, 'results');
fs.mkdirSync(dir, { recursive: true });
const earlier = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().at(-1);
const file = path.join(dir, `${summary.ran_at.replace(/[:.]/g, '-')}_${summary.prompt_version}.json`);
fs.writeFileSync(file, JSON.stringify({ summary, rows }, null, 2));

console.log('\nSummary', summary);
if (earlier) {
  const before = JSON.parse(fs.readFileSync(path.join(dir, earlier), 'utf8')).summary;
  console.log(`\nChange since ${before.prompt_version} (${before.ran_at.slice(0, 10)}):`);
  for (const key of ['avg_score', 'avg_words', 'banned_total', 'repeated_openings_total', 'long_hooks_total', 'avg_seconds']) {
    const delta = Number((summary[key] - before[key]).toFixed(1));
    console.log(`  ${key.padEnd(26)} ${before[key]} -> ${summary[key]} (${delta > 0 ? '+' : ''}${delta})`);
  }
}
console.log('\nSaved', file);
