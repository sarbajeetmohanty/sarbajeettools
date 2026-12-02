import { $, $$, api, html, mount, modal, onSubmit, copy, guard, confirmDialog, date, toast } from '../ui.js';
import { icon } from '../icons.js';
import { radar, highlight } from '../charts.js';
import { watchButton } from '../video.js';

const statusChip = (s) =>
  ({
    done: html`<span class="chip green">Ready</span>`,
    failed: html`<span class="chip red">Failed</span>`,
    running: html`<span class="chip accent">Working</span>`,
    queued: html`<span class="chip">Queued</span>`,
  })[s];

const runItem = (g) => html`<a class="item" href="#/run/${g.id}">
  <span class="item-mark" aria-hidden="true">${[...g.title.trim()][0]?.toUpperCase()}</span>
  <span class="item-main"><b>${g.title}</b><small>${g.options.platform} · ${g.options.language} · ${date(g.created_at)}</small></span>
  ${statusChip(g.status)}
</a>`;

const select = (label, name, values, current) => html`<label class="field">${label}
  <select name="${name}">${values.map((v) => html`<option ${v === current ? 'selected' : ''}>${v}</option>`)}</select></label>`;

const pills = (label, name, values, current) => {
  const chosen = values.includes(current) ? current : values[0];
  return html`<fieldset class="pills"><legend>${label}</legend>${values.map(
    (v) => html`<label><input type="radio" name="${name}" value="${v}" ${v === chosen ? 'checked' : ''}><span>${v}</span></label>`
  )}</fieldset>`;
};

/** A full list of languages, plus a box for any other one. */
function languageField(label, name, languages, current) {
  const listed = current === 'same' || languages.some((l) => l.name === current);
  const group = (title, items) => html`<optgroup label="${title}">${items.map((l) => html`<option value="${l.name}" ${l.name === current ? 'selected' : ''}>${l.name}${l.native && l.native !== l.name ? ` · ${l.native}` : ''}</option>`)}</optgroup>`;
  return html`<div class="lang-field">
    <label class="field">${label}
      <select name="${name}" data-lang>
        ${name === 'script_language' ? html`<option value="same" ${current === 'same' ? 'selected' : ''}>Same as hooks</option>` : ''}
        ${group('Popular', languages.slice(0, 4))}${group('India', languages.slice(4, 22))}${group('Elsewhere', languages.slice(22))}
        <option value="__other" ${listed ? '' : 'selected'}>Other language…</option>
      </select></label>
    <input name="${name}_other" maxlength="40" placeholder="Type the language" aria-label="${label}, other" value="${listed ? '' : current}" ${listed ? 'hidden' : ''}>
  </div>`;
}

/* ---------- Composer ---------- */

export async function studio(page, ctx) {
  const [options, { generations }, { formats }] = await Promise.all([api('/options'), api('/generations'), api('/formats')]);
  if (!ctx.alive()) return;
  const { user } = ctx.state;
  const { monthly_limit: limit, max_input_chars: max, deep_research: deep } = user.plan;
  const out = limit !== null && user.used >= limit;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('studio') || '{}'); } catch { /* storage unavailable */ }

  // A format shapes the format hooks, and the script when one is asked for.
  // Formats are made for one platform or for both, so the list follows the platform that is picked.
  const startPlatform = options.platform.includes(saved.platform) ? saved.platform : options.platform[0];
  const choicesFor = (platform) => {
    const fits = formats.filter((f) => !f.platform || f.platform === 'all' || f.platform === platform);
    return [...(fits.length ? [['auto', 'Best fit']] : []), ...fits.map((f) => [String(f.id), f.name])];
  };
  // Any number of formats can be chosen, or none. "Best fit" lets the studio choose, so it stands alone.
  const formatPills = (platform, current = []) => {
    const list = choicesFor(platform);
    const picked = current.filter((v) => list.some(([id]) => id === v));
    return html`<fieldset class="pills"><legend>Choose any number, or none</legend>${list.map(
      ([v, name]) => html`<label><input type="checkbox" name="formats" value="${v}" ${picked.includes(v) ? 'checked' : ''}><span>${name}</span></label>`
    )}</fieldset>`;
  };
  const savedChoice = Array.isArray(saved.formats)
    ? saved.formats
    : saved.format !== undefined ? (saved.format && saved.format !== 'none' ? [saved.format] : []) : null;
  // Nothing saved yet: "Best fit" starts ticked, so formats shape the hooks from the very first run.
  const chosen = savedChoice ?? (formats.length ? ['auto'] : []);
  const MAX = options.total;
  let TOTAL = Math.max(1, Math.min(MAX, Number(saved.count) || MAX));

  const examples = [
    'Why most people never stick to a morning routine',
    'How to price your freelance work',
    'Skincare mistakes people make in their twenties',
  ];

  mount(page, html`
    <div class="page-head"><h1>What are you making?</h1></div>
    <form class="card composer">
      <textarea name="input" required minlength="4" maxlength="${max}" aria-label="Topic or script"
        placeholder="Type a topic, or paste your script"></textarea>
      <div class="composer-meta"><span id="kind">Topic</span><span id="count">0 / ${max.toLocaleString()}</span></div>
      <div class="composer-opts">
        <div class="langs">
          ${select('Platform', 'platform', options.platform, startPlatform)}
          ${languageField('Hook language', 'language', options.languages, saved.language || 'English')}
          <label class="check" id="roman-row"><input type="checkbox" name="roman" value="1" ${saved.roman ? 'checked' : ''}> Use English letters, as people type it</label>
        </div>
        <label class="check"><input type="checkbox" name="write_script" value="1" ${saved.write_script ? 'checked' : ''}> Also write a script</label>
        <div id="script-lang" hidden>${languageField('Script language', 'script_language', options.languages, saved.script_language || 'same')}</div>
        <p class="muted small">Any language works. Results are strongest in widely used ones.</p>
        <details class="advanced">
          <summary>Advanced options <small id="adv-note">Formats, hook mix, goal, tone, audience</small></summary>
          <div class="advanced-body">
        <section class="adv-group"><h4>Format</h4>
          <p class="muted small">Write the hooks, and the script, in a proven video format.</p>
          <div id="format-pills">${formatPills(startPlatform, chosen)}</div><div id="format-note"></div></section>
        <section class="adv-group"><h4>Hook mix</h4>
          <p class="muted small">How many hooks you get, and where they come from.</p>
        <div class="mix" id="mix">
          <div class="mix-head"><label class="count-field">How many hooks <input type="number" name="count" min="1" max="${MAX}" step="1" value="${TOTAL}" inputmode="numeric" aria-label="Number of hooks, 1 to ${MAX}"></label><small>Up to ${MAX}</small></div>
          <div class="mix-bar" aria-hidden="true"><i class="b"></i><i class="f"></i><i class="c"></i></div>
          <div class="mix-rows">
            <div class="mix-row"><span><i class="b"></i>From your hook bank<small id="bank-note"></small></span>
              <div class="stepper"><button type="button" data-step="bank" data-by="-1" aria-label="Fewer from the hook bank">−</button><output id="bank-n">0</output><button type="button" data-step="bank" data-by="1" aria-label="More from the hook bank">+</button></div></div>
            <div class="mix-row"><span><i class="f"></i>From the formats<small id="format-hint"></small></span>
              <div class="stepper"><button type="button" data-step="format" data-by="-1" aria-label="Fewer from the format">−</button><output id="format-n">0</output><button type="button" data-step="format" data-by="1" aria-label="More from the format">+</button></div></div>
            <div class="mix-row"><span><i class="c"></i>Creative<small>The rest, written fresh</small></span><output id="creative-n" class="plain">0</output></div>
          </div>
          <input type="hidden" name="bank"><input type="hidden" name="format_count">
        </div></section>
        <section class="adv-group"><h4>Style</h4>
          <p class="muted small">Who it is for and how it should sound.</p>
        <div class="triple">
          ${select('Goal', 'goal', options.goal, saved.goal)}
          ${select('Tone', 'tone', options.tone, saved.tone)}
          <label class="field">Audience (optional)<input name="audience" maxlength="300" placeholder="We can work it out"></label>
        </div></section>
          </div>
        </details>
      </div>
      <div class="composer-foot">
        <span class="mode ${deep ? 'on' : ''}">${icon('spark')}${deep ? 'Deep research' : 'Standard research'}</span>
        <button class="btn accent large" type="submit" ${out ? 'disabled' : ''} title="Ctrl + Enter">${out ? 'Monthly runs used up' : html`<span id="go">Write it</span>${icon('arrow')}`}</button>
      </div>
    </form>
    <div class="examples"><span>Try</span>${examples.map((x) => html`<button type="button" data-example="${x}">${x}</button>`)}</div>
    ${out ? html`<p class="notice section">You have used every run this month. <a href="#/account">See plans</a></p>` : ''}
    ${generations.length ? html`<div class="section"><h4>Recent</h4><div class="list">${generations.slice(0, 4).map(runItem)}</div></div>` : ''}
  `);

  const form = $('form', page);
  const input = form.elements.input;
  // How many hooks come from the bank and from the format; the rest is creative.
  // Hooks in the bank that suit the chosen platform.
  const bankN = () => (options.bank_by && options.bank_by[form.elements.platform.value] !== undefined ? options.bank_by[form.elements.platform.value] : options.bank);
  // The person's own last mix comes back as they left it. A first visit starts with up to 5 from
  // the bank, 5 from the ticked formats, and the rest creative.
  const hasSavedMix = saved.mix && Number.isFinite(saved.mix.bank) && Number.isFinite(saved.mix.format);
  const mix = hasSavedMix ? { bank: saved.mix.bank, format: saved.mix.format } : { bank: Math.min(5, bankN()), format: 0 };
  if (!hasSavedMix && new FormData(form).getAll('formats').length) mix.format = Math.min(5, TOTAL - mix.bank);
  const drawMix = () => {
    const chosenFormats = new FormData(form).getAll('formats');
    const hasFormat = chosenFormats.length > 0;
    if (!hasFormat) mix.format = 0;
    const typed = Math.floor(Number(form.elements.count.value));
    if (typed >= 1) TOTAL = Math.min(MAX, typed);
    mix.bank = Math.max(0, Math.min(mix.bank, bankN(), TOTAL));
    mix.format = Math.max(0, Math.min(mix.format, TOTAL - mix.bank));
    const creative = TOTAL - mix.bank - mix.format;
    $('#bank-n', page).textContent = mix.bank;
    $('#format-n', page).textContent = mix.format;
    $('#creative-n', page).textContent = creative;
    form.elements.bank.value = mix.bank;
    form.elements.format_count.value = mix.format;
    $('.mix-bar .b', page).style.flexGrow = mix.bank;
    $('.mix-bar .f', page).style.flexGrow = mix.format;
    $('.mix-bar .c', page).style.flexGrow = creative;
    $('#bank-note', page).textContent = bankN() ? `${bankN()} in your bank for this platform` : 'No hooks in your bank for this platform yet';
    $('#format-hint', page).textContent = hasFormat ? '' : 'Choose one or more formats above';
    // The closed "Advanced options" line says what is set inside it.
    $('#adv-note', page).textContent = !hasFormat ? 'Formats, hook mix, goal, tone, audience'
      : chosenFormats.includes('auto') ? 'Best fit format chosen'
      : `${chosenFormats.length} format${chosenFormats.length === 1 ? '' : 's'} chosen`;
    $$('[data-step="bank"]', page).forEach((b) => (b.disabled = !bankN()));
    $$('[data-step="format"]', page).forEach((b) => (b.disabled = !hasFormat));
    const script = form.elements.write_script.checked;
    const label = $('#go', page);
    if (label) label.textContent = script ? `Get ${TOTAL} ${TOTAL === 1 ? "hook" : "hooks"} and a script` : `Get ${TOTAL} ${TOTAL === 1 ? "hook" : "hooks"}`;
  };
  const describe = () => {
    const ids = new FormData(form).getAll('formats');
    const format = ids.length === 1 ? formats.find((f) => String(f.id) === ids[0]) : null;
    mount($('#format-note', page), format
      ? html`<div class="format-note">${format.description ? html`<p>${format.description}</p>` : ''}${format.reference_url ? watchButton(format.reference_url, 'See this format') : ''}</div>`
      : ids.length > 1
        ? html`<div class="format-note"><p>${ids.includes('auto') ? 'Best fit: the studio chooses the format.' : `${ids.length} formats chosen. The format hooks are spread across them, and the script uses the best fit among them.`}</p></div>`
        : '');
  };
  // Every choice is remembered as it is made, so it is the person's own default next time.
  const persist = () => {
    try {
      const fd = new FormData(form);
      const typed = (name) => (fd.get(name) === '__other' ? String(fd.get(`${name}_other`) || '').trim() : fd.get(name));
      localStorage.setItem('studio', JSON.stringify({
        platform: fd.get('platform'), goal: fd.get('goal'), tone: fd.get('tone'),
        formats: fd.getAll('formats'), write_script: !!fd.get('write_script'), roman: !!fd.get('roman'), count: TOTAL,
        mix: { bank: mix.bank, format: mix.format },
        language: typed('language') || 'English',
        script_language: typed('script_language') || 'same',
      }));
    } catch { /* storage unavailable: the choices just are not remembered */ }
  };
  // Shows the box for another language, and the script language only when a script is asked for.
  const drawLanguages = () => {
    $$('[data-lang]', page).forEach((select) => {
      const other = select.closest('.lang-field').querySelector('input');
      other.hidden = select.value !== '__other';
    });
    $('#script-lang', page).hidden = !form.elements.write_script.checked;
    const hooksIn = form.elements.language.value;
    $('#roman-row', page).hidden = hooksIn === 'English' || hooksIn === 'Hinglish';
  };
  form.addEventListener('change', (e) => {
    drawLanguages();
    if (e.target.name === 'platform') {
      // Another platform means another set of formats.
      const current = new FormData(form).getAll('formats');
      mount($('#format-pills', page), formatPills(e.target.value, current));
      describe();
      if (!new FormData(form).getAll('formats').length) mix.format = 0;
    }
    if (e.target.name === 'formats') {
      // "Best fit" stands alone; choosing a specific format cancels it.
      if (e.target.checked) {
        $$('input[name="formats"]', form).forEach((box) => {
          if (box !== e.target && (e.target.value === 'auto' || box.value === 'auto')) box.checked = false;
        });
      }
      describe();
      // Choosing a format starts with some hooks from it.
      if (new FormData(form).getAll('formats').length && mix.format === 0) mix.format = Math.min(5, TOTAL - mix.bank);
    }
    drawMix();
    persist();
  });
  form.elements.count.addEventListener('input', () => drawMix());
  form.elements.count.addEventListener('change', () => { form.elements.count.value = TOTAL; drawMix(); });
  $('#mix', page).addEventListener('click', (e) => {
    const button = e.target.closest('[data-step]');
    if (!button) return;
    mix[button.dataset.step] += Number(button.dataset.by);
    drawMix();
    persist();
  });
  describe();
  drawMix();
  drawLanguages();
  input.addEventListener('input', () => {
    const v = input.value.trim();
    $('#count', page).textContent = `${input.value.length.toLocaleString()} / ${max.toLocaleString()}`;
    $('#kind', page).textContent = v.length > 280 || v.split('\n').length > 3 ? 'Script' : 'Topic';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  $$('[data-example]', page).forEach((button) =>
    button.addEventListener('click', () => {
      input.value = button.dataset.example;
      input.dispatchEvent(new Event('input'));
      input.focus();
    })
  );
  onSubmit(form, async (values) => {
    const { platform, goal, tone } = values;
    const formatsPicked = new FormData(form).getAll('formats');
    const write_script = !!values.write_script;
    const pick = (value, other) => (value === '__other' ? other.trim() : value);
    const language = pick(values.language, values.language_other || '');
    if (!language) throw new Error('Type the language you want.');
    const script_language = values.script_language === 'same' ? '' : pick(values.script_language, values.script_language_other || '');
    const roman = !!values.roman;
    persist();
    const { id } = await api('/generations', { method: 'POST', body: { ...values, formats: formatsPicked, language, script_language, roman, write_script } });
    await ctx.refreshMe();
    location.hash = `#/run/${id}`;
  });
}

/* ---------- History ---------- */

export async function historyView(page, ctx) {
  const { generations } = await api('/generations');
  if (!ctx.alive()) return;
  mount(page, html`
    <div class="page-head"><h1>History</h1><a class="btn accent" href="#/studio">New run</a></div>
    ${generations.length
      ? html`<div class="list">${generations.map(runItem)}</div>`
      : html`<div class="card empty"><h3>Nothing yet</h3><p>Your first hooks are one topic away.</p><a class="btn accent" href="#/studio">Open the studio</a></div>`}
  `);
}

/* ---------- One run ---------- */

const STAGES = [
  ['understanding', 'Understanding the topic'],
  ['researching', 'Researching the audience'],
  ['matching', 'Choosing from your hook bank'],
  ['writing', 'Writing the hooks'],
  ['polishing', 'Checking and sharpening them'],
  ['scripting', 'Writing the script'],
];

const progress = (g) => {
  const steps = STAGES.filter(([key]) => (key === 'scripting' ? g.options.script && g.options.script !== 'none' : key === 'matching' ? g.options.mix?.bank > 0 : true));
  const at = Math.max(0, steps.findIndex((s) => s[0] === g.stage));
  return html`<div class="progress" role="status">
    <h2>${g.title}</h2>
    <div class="track" aria-hidden="true"><i style="width:${((at + 0.6) * 100) / steps.length}%"></i></div>
    <ol>${steps.map(([, title], i) => html`<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><i>${i < at ? '✓' : i + 1}</i>${title}</li>`)}</ol>
    <p>${Date.now() - g.created_at > 90_000
      ? 'The AI service is busy, so this is taking longer than usual.'
      : 'Usually a minute or two.'} You can leave and find it in History.</p>
  </div>`;
};

const section = (title, body) => (body ? html`<div class="block-text"><h4>${title}</h4>${body}</div>` : '');
const chips = (title, list, tone = '') =>
  section(title, list?.length ? html`<div class="row">${list.map((x) => html`<span class="chip wrap-text ${tone}">${x}</span>`)}</div>` : '');
const column = (title, list, tone) =>
  list?.length ? html`<div class="col ${tone}"><h4>${title}</h4>${list.map((x) => html`<span>${x}</span>`)}</div>` : '';
const shot = (title, value) =>
  value ? html`<div class="beat"><h4>${title}</h4><p dir="auto">${value}</p><button class="icon-btn" data-copy="${value}" aria-label="Copy: ${title}" title="Copy">${icon('copy')}</button></div>` : '';
const quote = (title, value) =>
  section(title, value ? html`<div class="quote"><span dir="auto">${value}</span><button class="btn small" data-copy="${value}">Copy</button></div>` : '');

const SOURCE = { bank: 'Hook bank', format: 'Format', creative: 'Creative' };

// What stands behind a rating: the editor's judgement, plus real results when there are any.
const scoreWhy = (h) =>
  h.score_basis === 'editor and results'
    ? `Editor score ${h.editor_score}, ${h.history_delta > 0 ? 'raised' : 'lowered'} by ${Math.abs(h.history_delta)} from real views. ${(h.history_notes || []).join(' ')}`
    : 'The editor\'s score for this line. It is a judgement, not a view prediction. It starts moving with your results once you log posts.';

const hookCard = (h, i) => html`<article class="hook ${i === 0 ? 'best' : ''}" style="animation-delay:${Math.min(i, 6) * 60}ms">
  <div class="hook-top">
    <span class="score" role="img" aria-label="Score ${h.score} out of 100" title="${scoreWhy(h)}">${h.score}</span>
    <div class="hook-body">
      <p class="hook-line" dir="auto">${h.hook}</p>
      <div class="row">
        ${i === 0 ? html`<span class="tag hot">Strongest</span>` : ''}${h.edited ? html`<span class="tag" title="The editor rewrote this hook to make it sharper">Sharpened</span>` : ''}
        <span class="tag src-${h.source || 'creative'}">${h.source === 'format' && h.format_name ? `Format: ${h.format_name}` : SOURCE[h.source] || 'Creative'}</span>
        ${h.source === 'bank' ? html`<span class="tag">${h.category}</span>` : ''}
        <span class="tag">${h.reach} reach</span>
      </div>
    </div>
    <button class="btn small copy" data-copy="${h.hook}">${icon('copy')}Copy</button>
  </div>
  <div class="source">${h.reference_url ? watchButton(h.reference_url) : ''}<button class="btn small" data-posted="${i}">I posted this</button></div>
  <details>
    <summary>Take it apart</summary>
    <div class="detail">
      <div class="beats">${shot('Say next', h.next_line)}${shot('Show', h.visual_idea)}${shot('On screen', h.on_screen_text)}</div>
      <div class="anatomy-view">
        <p class="marked" dir="auto">${highlight(h.hook, h.words)}</p>
        ${h.words?.length ? html`<ul class="legend">${h.words.map((w, n) => html`<li><i class="t${(n % 3) + 1}"></i><span><b dir="auto">${w.phrase}</b> ${w.why}</span></li>`)}</ul>` : ''}
      </div>
      <div class="split">
        <div class="stack">
          ${section('Why it works', h.why_it_works ? html`<p>${h.why_it_works}</p>` : '')}
          ${chips('Triggers', h.psychology, 'blue')}
          ${section('Delivery', h.delivery_tip ? html`<p>${h.delivery_tip}</p>` : '')}
        </div>
        ${radar(h.scores)}
      </div>
      ${quote('Broader version', h.broad_version)}
      ${quote('Alternate version', h.alternate_version)}
      ${section('Template', html`<div class="template">${h.template_used}</div>`)}
      ${h.template_id ? '' : html`<p class="muted small">Written fresh, so there is no reference video.</p>`}
      <p class="muted small">${h.angle} · for ${h.target_audience}</p>
    </div>
  </details>
</article>`;

function audienceTab(r) {
  const p = r.primary_audience || {};
  return html`<div class="stack">
    <div class="persona">
      <span class="tag hot">Primary viewer</span>
      <h2>${p.who}</h2>
      <p>${p.profile}</p>
      ${p.awareness ? html`<span class="tag">${p.awareness}</span>` : ''}
    </div>
    <div class="trio">${column('Pains', p.pains, 'c-red')}${column('Desires', p.desires, 'c-green')}${column('Objections', p.objections, 'c-blue')}</div>
    ${r.audience_language?.length ? html`<div class="card">${chips('Words they use', r.audience_language)}</div>` : ''}
    ${r.secondary_audiences?.length ? html`<div class="section"><h4>Also cares</h4><div class="grid-3">${r.secondary_audiences.map(
      (a) => html`<div class="card mini"><h3>${a.who}</h3><p>${a.why_they_care}</p></div>`
    )}</div></div>` : ''}
  </div>`;
}

const broadTab = (r) => {
  const steps = r.reach_ladder || [];
  return html`<div class="stack">
    <ol class="funnel">${steps.map((l, i) => html`<li style="--w:${Math.round(64 + (36 * (i + 1)) / Math.max(steps.length, 1))}%">
      <span class="tag">${l.level}</span><h3>${l.audience}</h3><p dir="auto">“${l.sample_line}”</p></li>`)}</ol>
    ${r.broadening_moves?.length ? html`<div class="section"><h4>Ways to widen it</h4><div class="grid-3">${r.broadening_moves.map(
      (m) => html`<div class="card mini"><h3>${m.move}</h3><p dir="auto">“${m.example}”</p></div>`
    )}</div></div>` : ''}
  </div>`;
};

const anglesTab = (r) => html`<div class="grid-3">${(r.creative_angles || []).map((a, i) => html`<div class="card angle">
  <b>${String(i + 1).padStart(2, '0')}</b><h3>${a.name}</h3><p>${a.idea}</p><span class="chip wrap-text">${a.audience}</span></div>`)}</div>`;

function reverseTab(g) {
  const r = g.research;
  const meta = g.meta;
  const x = r.reverse_engineering || {};
  const s = r.script_review || {};
  return html`<div class="stack">
    <div class="persona">
      <span class="tag hot">Why a stranger stops</span>
      <h2 class="long">${x.why_stop_scrolling}</h2>
    </div>
    <div class="trio">${column('Beliefs to challenge', x.beliefs_to_challenge, 'c-red')}${column('Curiosity gaps', x.curiosity_gaps, 'c-green')}${column('Emotions', x.emotional_drivers, 'c-blue')}</div>
    ${g.options.inputType === 'script' && s.current_opening ? html`<div class="card detail">
      ${section('Your current opening', html`<div class="quote"><span dir="auto">${s.current_opening}</span></div>`)}
      <div class="trio">${column('Strengths', s.strengths, 'c-green')}${column('Weaknesses', s.weaknesses, 'c-red')}</div></div>` : ''}
    ${r.cautions?.length ? html`<div class="notice"><b>Handle with care:</b> ${r.cautions.join(' · ')}</div>` : ''}
    <details class="fold"><summary>The idea and the strategy</summary><div class="detail">
      ${section('Idea', html`<p>${r.summary}</p>`)}
      ${section('Promise', html`<p>${r.core_promise}</p>`)}
      ${section('Tension', html`<p>${r.hidden_tension}</p>`)}
      ${section('Strategy', html`<p>${g.results.strategy}</p>`)}
    </div></details>
    <details class="fold"><summary>How this was researched</summary><div class="detail">
      <div class="row">
        <span class="chip">${meta.deepResearch ? 'Deep research' : 'Standard research'}</span>
        <span class="chip">${meta.liveSearch ? 'Live web search' : 'No live web search'}</span>
        <span class="chip">${meta.searchSignals} search suggestions</span>
        <span class="chip">${meta.templatesConsidered} of ${meta.libraryTemplates} templates</span>
      </div>
      ${chips('What people are typing', meta.signals)}
      ${section('Sources', meta.sources?.length ? html`<ul class="clean">${meta.sources.map((src) => html`<li><a class="link" href="${/^https?:\/\//.test(src.url) ? src.url : '#'}" target="_blank" rel="noopener noreferrer">${src.title}</a></li>`)}</ul>` : '')}
    </div></details>
  </div>`;
}

const spokenScript = (script, hooks, pick) =>
  [hooks[pick]?.hook, script.openings?.find((o) => o.hook_number === pick + 1)?.bridge, ...script.sections.map((s) => s.spoken), script.closing_line]
    .filter(Boolean)
    .join('\n');

function scriptTab(g, pick) {
  const script = g.results.script;
  if (!script) return html`<div class="notice">${g.results.scriptError}</div>`;
  const hooks = g.results.hooks.slice(0, 5);
  const bridge = script.openings?.find((o) => o.hook_number === pick + 1)?.bridge;
  const line = (beat, spoken, visual, screen, tone = '') => html`<li class="${tone}"><span>${beat}</span><div><p dir="auto">${spoken}</p>
    ${visual || screen ? html`<small>${visual ? html`<b>Show:</b> ${visual}` : ''}${screen ? html` <b>Screen:</b> <i dir="auto">${screen}</i>` : ''}</small>` : ''}</div></li>`;
  return html`<div class="stack">
    <div class="persona">
      <span class="tag hot">Format: ${script.format}</span>
      <h2 class="long">${script.why_format}</h2>
      ${script.length_seconds ? html`<span class="tag">About ${script.length_seconds} seconds${script.words ? ` · ${script.words} words` : ''}</span>` : ''}
      ${script.reference_url ? watchButton(script.reference_url, 'See this format') : ''}
    </div>
    <div class="row between">
      <fieldset class="pills numbered" aria-label="Opening hook"><legend>Opening hook</legend>${hooks.map(
        (h, i) => html`<label title="${h.hook}"><input type="radio" name="opening" value="${i}" ${i === pick ? 'checked' : ''}><span>${i + 1}</span></label>`
      )}</fieldset>
      <button class="btn accent" data-script>${icon('copy')}Copy script</button>
    </div>
    <ol class="sheet card">
      ${line('Hook', hooks[pick].hook, hooks[pick].visual_idea, hooks[pick].on_screen_text, 'lead')}
      ${bridge ? line('Bridge', bridge) : ''}
      ${script.sections.map((s) => line(s.beat, s.spoken, s.visual, s.on_screen_text))}
      ${script.closing_line ? line('Close', script.closing_line) : ''}
    </ol>
  </div>`;
}

function results(page, g, user) {
  const r = g.research;
  const hooks = g.results.hooks;
  const emptyLibrary = user.permissions.admin && g.meta.libraryTemplates === 0;
  let pick = 0;
  let filter = 'all';
  const wantsScript = g.results.script || g.results.scriptError;
  const wanted = g.meta.requested;
  const gave = g.meta.mix;
  const tabs = [
    ['Hooks', () => {
      const counts = { all: hooks.length, bank: gave?.bank || 0, format: gave?.format || 0, creative: gave?.creative || 0 };
      const shown = hooks.map((h, i) => [h, i]).filter(([h]) => filter === 'all' || h.source === filter);
      return html`
        ${emptyLibrary ? html`<div class="notice">Your hook bank is empty, so these hooks are all creative. <a href="#/add">Add hooks</a></div>` : ''}
        ${!emptyLibrary && wanted && gave && wanted.bank > gave.bank ? html`<div class="notice">You asked for ${wanted.bank} from the hook bank and it supplied ${gave.bank}. The rest are creative.</div>` : ''}
        <div class="filter-row" role="group" aria-label="Show hooks from">${[['all', 'All'], ['bank', 'Hook bank'], ['format', 'Format'], ['creative', 'Creative']]
          .filter(([k]) => k === 'all' || counts[k])
          .map(([k, label]) => html`<button class="filter" data-filter="${k}" aria-pressed="${filter === k}">${label}<b>${counts[k]}</b></button>`)}</div>
        ${shown.map(([h, i]) => hookCard(h, i))}`;
    }],
    ...(wantsScript ? [['Script', () => scriptTab(g, pick)]] : []),
    ['Audience', () => audienceTab(r)],
    ['Go broader', () => broadTab(r)],
    ['Angles', () => anglesTab(r)],
    ['Breakdown', () => reverseTab(g)],
  ];
  mount(page, html`
    <div class="page-head">
      <div><h1>${g.title}</h1>
        <div class="row">${[g.options.platform, g.options.goal, g.options.tone, g.options.language].map((v) => html`<span class="chip">${v}</span>`)}
          ${g.meta.learnedFrom ? html`<span class="chip accent">Tuned to your ${g.meta.learnedFrom} reviewed ${g.meta.learnedFrom === 1 ? 'video' : 'videos'}</span>` : ''}</div></div>
      <div class="row">
        <button class="btn" data-all>Copy hooks</button>
        <button class="btn" data-review>Review after posting</button>
        <button class="btn danger" data-delete>Delete</button>
        <a class="btn accent" href="#/studio">New run</a>
      </div>
    </div>
    <div class="tabs" role="tablist">${tabs.map(([name], i) => html`<button role="tab" id="tab-${i}" aria-controls="panel" data-tab="${i}">${name}</button>`)}</div>
    <div id="panel" role="tabpanel"></div>`);

  const show = (i) => {
    mount($('#panel', page), tabs[i][1]());
    $('#panel', page).setAttribute('aria-labelledby', `tab-${i}`);
    $$('[data-tab]', page).forEach((b) => {
      const on = Number(b.dataset.tab) === i;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  show(0);

  page.addEventListener('change', (e) => {
    if (e.target.name !== 'opening') return;
    pick = Number(e.target.value);
    show(1);
    $(`input[name="opening"][value="${pick}"]`, page).focus();
  });

  $('[role="tablist"]', page).addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = (Number(e.target.dataset.tab) + step + tabs.length) % tabs.length;
    show(next);
    $(`#tab-${next}`, page).focus();
  });

  page.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.tab) show(Number(button.dataset.tab));
    if (button.dataset.filter) {
      filter = button.dataset.filter;
      show(0);
    }
    if (button.dataset.copy) copy(button.dataset.copy);
    if (button.dataset.posted !== undefined) {
      const at = Number(button.dataset.posted);
      modal(
        html`<h2>Track this hook</h2>
          <p class="muted" dir="auto">${hooks[at].hook}</p>
          <form class="stack">
            <label class="field">Views so far (optional)<input name="views" maxlength="20" placeholder="Example: 12k"></label>
            <label class="field">Link to your post (optional)<input name="posted_url" maxlength="500" placeholder="https://www.instagram.com/reel/…"></label>
            <div class="row end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>
          </form>`,
        (dialog, close) =>
          onSubmit($('form', dialog), async (values) => {
            await api('/posts', { method: 'POST', body: { ...values, generation_id: g.id, hook_index: at } });
            close(true);
            toast('Saved. Add the views later under Results.');
          })
      );
    }
    if ('script' in button.dataset) copy(spokenScript(g.results.script, hooks, pick));
    if ('review' in button.dataset) {
      const script = g.results.script ? spokenScript(g.results.script, hooks, pick) : hooks[0].hook;
      try { sessionStorage.setItem('review', JSON.stringify({ title: g.title.slice(0, 90), script, platform: g.options.platform })); } catch { /* ignore */ }
      location.hash = '#/review/new';
    }
    if ('all' in button.dataset) copy(hooks.map((h, i) => `${i + 1}. ${h.hook}`).join('\n'));
    if ('delete' in button.dataset && (await confirmDialog('Delete this run?', 'Its text and results will be erased. The monthly run stays counted.', 'Delete'))) {
      guard(async () => {
        await api(`/generations/${g.id}`, { method: 'DELETE' });
        toast('Deleted');
        location.hash = '#/history';
      });
    }
  });
}

export async function runView(page, ctx) {
  let timer;
  let stopped = false;
  let misses = 0;
  let shownStage = '';
  const load = async () => {
    let g;
    try {
      g = (await api(`/generations/${Number(ctx.param)}`)).generation;
    } catch (error) {
      // A brief network drop should not end the wait.
      if (!stopped && !error.status && ++misses < 6) {
        timer = setTimeout(() => guard(load), 4000);
        return;
      }
      throw error;
    }
    if (stopped || !ctx.alive()) return;
    misses = 0;
    if (g.status === 'done') {
      results(page, g, ctx.state.user);
      ctx.refreshMe().catch(() => {});
    } else if (g.status === 'failed') {
      mount(page, html`<div class="card empty"><h3>This run did not finish</h3><p>${g.error}</p><p>It has not been counted against your plan.</p>
        <button class="btn accent" data-again>Try again</button></div>`);
      ctx.refreshMe().catch(() => {});
      $('[data-again]', page).addEventListener('click', () =>
        guard(async () => {
          const { id } = await api('/generations', { method: 'POST', body: {
              ...g.options,
              format: undefined,
              formats: g.options.format === 'auto' ? ['auto'] : g.options.format_ids || (g.options.format_id ? [g.options.format_id] : []),
              input: g.input,
              write_script: !!g.options.script && g.options.script !== 'none',
              script_language: g.options.script_language === g.options.language ? '' : g.options.script_language,
              count: g.options.mix?.total,
              bank: g.options.mix?.bank,
              format_count: g.options.mix?.format,
            } });
          location.hash = `#/run/${id}`;
        })
      );
    } else {
      const view = `${g.stage}:${Date.now() - g.created_at > 90_000}`;
      if (shownStage !== view) {
        shownStage = view;
        mount(page, progress(g));
      }
      timer = setTimeout(() => guard(load), 2000);
    }
  };
  await load();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
