import { all, one, run, now } from '../db.js';
import { fail, text, rateLimit } from '../http.js';
import { requireUser, publicUser, isAdmin } from '../auth.js';
import { pumpGenerations } from '../jobs.js';
import { findFormat } from './formats.js';
import { LANGUAGES, cleanLanguage } from '../languages.js';

export const OPTIONS = {
  platform: PLATFORMS,
  goal: ['Maximum reach', 'Followers', 'Leads and sales', 'Authority and trust'],
  tone: ['Natural', 'Bold', 'Calm and expert', 'Storytelling', 'Playful'],
};

/** Adds the current reference video of each hook's source, if this person may see that hook. */
function withReferences(results, user) {
  if (!results) return results;
  const find = `SELECT reference_url FROM hooks WHERE id = ? ${isAdmin(user) ? '' : `AND visibility = 'global'`}`;
  const format = results.script?.format_id && findFormat(user, results.script.format_id);
  return {
    ...results,
    script: results.script && { ...results.script, reference_url: format?.reference_url || '' },
    hooks: results.hooks.map((h) => ({ ...h, reference_url: (h.template_id && one(find, h.template_id)?.reference_url) || '' })),
  };
}

import { PLATFORMS } from '../platforms.js';
const choice = (value, list) => (list.includes(value) ? value : list[0]);

function findOwn(ctx) {
  const row = one('SELECT * FROM generations WHERE id = ? AND user_id = ? AND deleted_at IS NULL', Number(ctx.params.id), ctx.user.id);
  if (!row) fail(404, 'Not found.');
  return row;
}

export default function (router) {
  // The choices, plus how many ready hooks this person's hook bank holds.
  router.get('/api/options', requireUser, ({ user }) => ({
    ...OPTIONS,
    languages: LANGUAGES,
    bank: one(`SELECT COUNT(*) AS n FROM hooks WHERE status = 'ready' ${isAdmin(user) ? '' : `AND visibility = 'global'`}`).n,
    // Ready hooks per platform: a hook made for both counts for each.
    bank_by: Object.fromEntries(PLATFORMS.map((p) => [p, one(`SELECT COUNT(*) AS n FROM hooks WHERE status = 'ready' AND platform IN ('all', ?) ${isAdmin(user) ? '' : `AND visibility = 'global'`}`, p).n])),
    total: 15,
  }));

  router.post('/api/generations', requireUser, ({ user, body }) => {
    rateLimit(`generate:${user.id}`, 20, 10 * 60_000);
    const me = publicUser(user);
    if (!isAdmin(user) && me.used >= me.plan.monthly_limit) {
      fail(402, `You have used all ${me.plan.monthly_limit} runs on the ${me.plan.name} plan this month.`);
    }
    const running = one(`SELECT COUNT(*) AS n FROM generations WHERE user_id = ? AND status IN ('queued','running')`, user.id).n;
    if (running >= 3) fail(429, 'Let your current runs finish first.');

    const input = text(body.input, 'Topic or script', { min: 4, max: me.plan.max_input_chars });
    const options = {
      inputType: input.length > 280 || input.split('\n').length > 3 ? 'script' : 'topic',
      platform: choice(body.platform, OPTIONS.platform),
      goal: choice(body.goal, OPTIONS.goal),
      tone: choice(body.tone, OPTIONS.tone),
      audience: typeof body.audience === 'string' ? body.audience.trim().slice(0, 300) : '',
      deep: !!me.plan.deep_research,
    };
    // Any language works. The script can be in a different language from the hooks.
    const language = cleanLanguage(body.language);
    if (!language) fail(400, 'Choose a language from the list, or type its name.');
    options.language = language;
    const scriptLanguage = cleanLanguage(body.script_language, language);
    if (!scriptLanguage) fail(400, 'Choose a language from the list, or type its name.');
    options.script_language = scriptLanguage;
    // English letters for languages normally written in their own script.
    options.roman = body.roman === true || body.roman === 'true' || body.roman === 'on' || body.roman === '1';
    // Formats: none, "auto" (pick the best fit from all of them), or one or several saved formats by number.
    // The older single "format" field is still accepted.
    const listed = Array.isArray(body.formats) ? body.formats : typeof body.formats === 'string' ? body.formats.split(',') : [];
    let picked = [...new Set(listed.map((v) => String(v).trim()).filter((v) => v && v !== 'none'))];
    if (!picked.length && body.format && String(body.format) !== 'none') picked = [String(body.format)];
    if (picked.length > 12) fail(400, 'Choose up to 12 formats.');
    let wanted = 'none';
    if (picked.includes('auto')) {
      wanted = 'auto';
    } else if (picked.length) {
      const found = picked.map((id) => {
        const format = findFormat(user, id);
        if (!format) fail(400, 'One of the formats is not available. Choose again.');
        if (format.platform !== 'all' && format.platform !== options.platform) fail(400, `${format.name} is for ${format.platform}. Choose another one.`);
        return format;
      });
      options.format_ids = found.map((f) => f.id);
      options.format_names = found.map((f) => f.name);
      if (found.length === 1) {
        options.format_id = found[0].id;
        options.format_name = found[0].name;
        wanted = String(found[0].id);
      } else {
        wanted = 'multi';
      }
    }
    options.format = wanted;
    // A script is only written when asked for. With several formats chosen it uses the best fit among them.
    const script = body.write_script === true || body.write_script === 'true' || body.write_script === 'on' || body.write_script === '1';
    options.script = !script ? 'none' : wanted === 'none' ? 'free' : wanted === 'auto' || wanted === 'multi' ? 'auto' : 'format';
    // How the 15 hooks are shared out. Whatever is not taken from the hook bank or a format is creative.
    const count = (value, max) => Math.max(0, Math.min(max, Math.floor(Number(value)) || 0));
    // The person picks how many hooks they want, from 1 to 15.
    const total = Math.max(1, Math.min(15, Math.floor(Number(body.count)) || 15));
    const bank = count(body.bank ?? 5, total);
    const format = wanted === 'none' ? 0 : count(body.format_count, total - bank);
    options.mix = { total, bank, format, creative: total - bank - format };
    const title = input.split('\n')[0].slice(0, 90);
    const { lastInsertRowid } = run(
      'INSERT INTO generations (user_id, title, input, options, created_at) VALUES (?, ?, ?, ?, ?)',
      user.id, title, input, JSON.stringify(options), now()
    );
    pumpGenerations();
    return { id: Number(lastInsertRowid) };
  });

  router.get('/api/generations', requireUser, ({ user }) => ({
    generations: all(
      `SELECT id, title, status, created_at, options FROM generations
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 100`,
      user.id
    ).map((g) => ({ ...g, options: JSON.parse(g.options) })),
  }));

  router.get('/api/generations/:id', requireUser, (ctx) => {
    const g = findOwn(ctx);
    const parse = (s) => (s ? JSON.parse(s) : null);
    return {
      generation: {
        id: g.id, title: g.title, input: g.input, status: g.status, stage: g.stage, error: g.error, created_at: g.created_at,
        options: parse(g.options), research: parse(g.research), results: withReferences(parse(g.results), ctx.user), meta: parse(g.meta),
      },
    };
  });

  // Soft delete: removing history must not give back monthly runs.
  router.del('/api/generations/:id', requireUser, (ctx) => {
    const g = findOwn(ctx);
    if (g.status === 'running' || g.status === 'queued') fail(409, 'Wait for this run to finish.');
    run(
      `UPDATE generations SET deleted_at = ?, title = '', input = '', research = NULL, results = NULL, meta = NULL, error = NULL WHERE id = ?`,
      now(), g.id
    );
    return { ok: true };
  });
}
