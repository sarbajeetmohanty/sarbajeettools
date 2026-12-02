// "What works": reviews of posted videos and the playbook learned from them.
import { $, api, html, mount, onSubmit, copy, guard, confirmDialog, date, toast } from '../ui.js';
import { icon } from '../icons.js';
import { retention } from '../charts.js';

const statusChip = (r) =>
  ({
    done: html`<span class="score small-score" title="Score">${r.summary?.score}</span>`,
    failed: html`<span class="chip red">Failed</span>`,
    running: html`<span class="chip accent">Reviewing</span>`,
    queued: html`<span class="chip">Queued</span>`,
  })[r.status];

const column = (title, list, tone) =>
  list?.length ? html`<div class="col ${tone}"><h4>${title}</h4>${list.map((x) => html`<span>${x}</span>`)}</div>` : '';

/* ---------- Overview ---------- */

/** Average score of the reviewed videos in each group, best first. */
function groups(reviews, key) {
  const found = new Map();
  for (const r of reviews) {
    const name = r.summary?.[key]?.trim();
    if (!name) continue;
    const g = found.get(name.toLowerCase()) || { name, total: 0, count: 0 };
    g.total += Number(r.summary.score) || 0;
    g.count += 1;
    found.set(name.toLowerCase(), g);
  }
  return [...found.values()].map((g) => ({ ...g, score: Math.round(g.total / g.count) })).sort((a, b) => b.score - a.score).slice(0, 6);
}

const ranking = (title, list) =>
  list.length
    ? html`<div class="card ranking"><h4>${title}</h4>${list.map(
        (g) => html`<div class="rank"><span>${g.name}<small>${g.count} ${g.count === 1 ? 'video' : 'videos'}</small></span>
          <div class="meter"><i style="width:${g.score}%"></i></div><b>${g.score}</b></div>`
      )}</div>`
    : '';

export async function performance(page, ctx) {
  let timer;
  let stopped = false;
  let shown = '';
  const load = async () => {
    const { reviews, playbook } = await api('/reviews');
    if (stopped || !ctx.alive()) return;
    const done = reviews.filter((r) => r.status === 'done');
    const waiting = reviews.some((r) => r.status === 'queued' || r.status === 'running') || (done.length && !playbook);
    const view = JSON.stringify([reviews, playbook]);
    if (view !== shown) {
      shown = view;
      mount(page, html`
        <div class="page-head"><h1>What works</h1><a class="btn accent" href="#/review/new">${icon('add')}Review a video</a></div>
        ${reviews.length ? '' : html`<div class="card empty">
          <h3>Teach it what works for you</h3>
          <p>After you post, add the script and the retention graph.</p>
          <a class="btn accent large" href="#/review/new">Review a video</a></div>`}
        ${playbook ? html`<div class="stack">
          <div class="persona"><span class="tag hot">Your playbook · ${playbook.reviews} ${playbook.reviews === 1 ? 'video' : 'videos'}</span>
            <h2 class="long">${playbook.headline}</h2><p>New runs follow this automatically.</p></div>
          <div class="trio">${column('Working', playbook.working, 'c-green')}${column('Not working', playbook.not_working, 'c-red')}${column('Rules for next time', playbook.rules, 'c-blue')}</div>
          ${playbook.try_next?.length ? html`<div class="card"><h4>Try next</h4><ul class="clean">${playbook.try_next.map((x) => html`<li>${x}</li>`)}</ul></div>` : ''}
        </div>` : done.length ? html`<div class="notice">Updating your playbook…</div>` : ''}
        ${done.length > 1 ? html`<div class="section"><h4>Average score</h4><div class="grid-2">${ranking('By hook pattern', groups(done, 'pattern'))}${ranking('By format', groups(done, 'format'))}</div></div>` : ''}
        ${reviews.length ? html`<div class="section"><h4>Reviewed videos</h4><div class="list">${reviews.map((r) => html`<a class="item" href="#/review/${r.id}">
          <span class="item-mark" aria-hidden="true">${[...r.title.trim()][0]?.toUpperCase()}</span>
          <span class="item-main"><b>${r.title}</b><small>${[r.platform, r.summary?.pattern, r.metrics?.views !== undefined ? `${r.metrics.views.toLocaleString()} views` : '', date(r.created_at)].filter(Boolean).join(' · ')}</small></span>
          ${statusChip(r)}</a>`)}</div></div>` : ''}
      `);
    }
    clearTimeout(timer);
    if (waiting) timer = setTimeout(() => guard(load), 5000);
  };
  await load();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/* ---------- New review ---------- */

/** Shrinks a screenshot in the browser, so uploads stay small and fast. */
function readPicture(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Choose a PNG, JPG or WebP picture.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.onload = () => {
      const picture = new Image();
      picture.onerror = () => reject(new Error('That file is not a picture.'));
      picture.onload = () => {
        const scale = Math.min(1, 1800 / Math.max(picture.width, picture.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(picture.width * scale);
        canvas.height = Math.round(picture.height * scale);
        const draw = canvas.getContext('2d');
        draw.fillStyle = '#fff';
        draw.fillRect(0, 0, canvas.width, canvas.height);
        draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      picture.src = reader.result;
    };
    return reader.readAsDataURL(file);
  });
}

const number = (label, name, hint = '') =>
  html`<label class="field">${label}<input name="${name}" inputmode="decimal" placeholder="${hint}" autocomplete="off"></label>`;

async function newReview(page, ctx) {
  const options = await api('/options');
  if (!ctx.alive()) return;
  const { user } = ctx.state;
  let draft = {};
  try {
    draft = JSON.parse(sessionStorage.getItem('review') || '{}');
    sessionStorage.removeItem('review');
  } catch { /* storage unavailable */ }
  let graph = '';

  mount(page, html`
    <div class="page-head"><h1>Review a video</h1></div>
    <form class="stack">
      <div class="review-form">
        <div class="card stack">
          <label class="field">Script you posted<textarea name="script" required minlength="20" maxlength="${user.plan.max_input_chars}" placeholder="Paste exactly what was said">${draft.script || ''}</textarea></label>
          <label class="field">Title (optional)<input name="title" maxlength="90" value="${draft.title || ''}"></label>
          <label class="field">Platform<select name="platform">${options.platform.map((p) => html`<option ${p === draft.platform ? 'selected' : ''}>${p}</option>`)}</select></label>
        </div>
        <div class="stack">
          <label class="drop" id="drop">
            <input type="file" accept="image/png,image/jpeg,image/webp" id="file" class="sr-only">
            <span class="drop-empty">${icon('chart')}<b>Add retention graph</b><small>Screenshot: choose, drop or paste</small></span>
            <img alt="Your retention graph" hidden>
          </label>
          <div class="card numbers">
            ${number('Length (seconds)', 'length_seconds', '34')}${number('Avg watch (seconds)', 'average_watch_seconds', '12')}
            ${number('Skip rate (%)', 'skip_rate', '38')}${number('Views', 'views')}
            ${number('Follows', 'follows')}${number('Shares', 'shares')}${number('Saves', 'saves')}
          </div>
        </div>
      </div>
      <label class="field">Anything else? (optional)<input name="note" maxlength="600" placeholder="Posted at night, used trending audio…"></label>
      ${user.permissions.admin ? html`<fieldset class="pills"><legend>Who learns from this?</legend>
        <label><input type="radio" name="visibility" value="private" checked><span>Only me</span></label>
        <label><input type="radio" name="visibility" value="global"><span>Everyone's results</span></label></fieldset>` : ''}
      <div class="row between"><span class="muted">${user.plan.monthly_limit === null ? '' : 'Uses one run'}</span>
        <button class="btn accent large" type="submit">Analyse${icon('arrow')}</button></div>
    </form>`);

  const form = $('form', page);
  const drop = $('#drop', page);
  const file = $('#file', page);
  const take = (picked) =>
    guard(async () => {
      if (!picked) return;
      graph = await readPicture(picked);
      const preview = $('img', drop);
      preview.src = graph;
      preview.hidden = false;
      $('.drop-empty', drop).hidden = true;
    });
  file.addEventListener('change', () => take(file.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    take(e.dataTransfer.files[0]);
  });
  const paste = (e) => {
    const picked = [...(e.clipboardData?.files || [])][0];
    if (picked) { e.preventDefault(); take(picked); }
  };
  document.addEventListener('paste', paste);

  onSubmit(form, async (values) => {
    const { id } = await api('/reviews', { method: 'POST', body: { ...values, graph } });
    await ctx.refreshMe();
    location.hash = `#/review/${id}`;
  });
  return () => document.removeEventListener('paste', paste);
}

/* ---------- One review ---------- */

function reviewResult(page, r, ctx) {
  const a = r.analysis;
  const drops = a.drops || [];
  mount(page, html`
    <div class="page-head">
      <div><h1>${r.title}</h1><div class="row">${[r.platform, a.tags?.hook_pattern, a.tags?.format, a.tags?.topic].filter(Boolean).map((t) => html`<span class="chip">${t}</span>`)}</div></div>
      <div class="row"><button class="btn danger" data-delete>Delete</button><a class="btn accent" href="#/performance">What works</a></div>
    </div>
    <div class="stack">
      <div class="persona verdict"><span class="big-score">${a.overall_score}</span><h2 class="long">${a.verdict}</h2></div>

      <div class="card stack">
        <div class="row between"><h3>Retention</h3>
          <div class="row">
            ${r.metrics.skip_rate !== undefined ? html`<span class="chip ${r.metrics.skip_rate > 60 ? 'red' : 'accent'}">${Math.round(r.metrics.skip_rate)}% skipped</span>` : ''}
            ${a.retention?.readable ? html`<span class="chip accent">${Math.round(a.retention.three_second_percent)}% at 3s</span><span class="chip">${Math.round(a.retention.end_percent)}% at the end</span>` : ''}
          </div></div>
        ${a.retention?.readable
          ? html`${retention(a.retention.points, drops, r.metrics.length_seconds)}<p class="muted small">Estimated from your screenshot.</p>`
          : html`<p class="notice">${r.hasGraph ? 'The graph could not be read.' : 'No graph was added.'} This judgement uses the script and numbers only.</p>`}
        ${r.hasGraph ? html`<details class="fold"><summary>Your screenshot</summary><div class="detail"><img class="graph-shot" src="/api/reviews/${r.id}/graph" alt="The retention graph you added" loading="lazy"></div></details>` : ''}
      </div>

      ${drops.length ? html`<div class="section"><h4>${a.retention?.readable ? 'Where they left' : 'Likely weak spots'}</h4><ol class="drops">${drops.map((d, i) => html`<li>
        <b>${i + 1}</b>
        <div>${d.second === null ? '' : html`<div class="row"><span class="chip red">at ${Math.round(d.second)}s</span>${d.percent_lost ? html`<span class="chip">−${Math.round(d.percent_lost)}%</span>` : ''}</div>`}
          <p class="said" dir="auto">“${d.line}”</p><p>${d.why}</p><p class="fix"><strong>Fix:</strong> ${d.fix}</p></div></li>`)}</ol></div>` : ''}

      <div class="trio">${column('Worked', a.worked, 'c-green')}${column('Did not work', a.did_not_work, 'c-red')}${column('Next video', a.next_video, 'c-blue')}</div>

      <div class="card detail">
        <div class="row between"><h3>Your hook</h3><span class="chip accent">Score ${a.hook?.score}</span></div>
        <div class="quote"><span dir="auto">${a.hook?.line}</span></div>
        <p>${a.hook?.diagnosis}</p>
        ${(a.hook?.better || []).map((h) => html`<div class="quote"><span dir="auto">${h}</span><button class="btn small" data-copy="${h}">Copy</button></div>`)}
      </div>

      <details class="fold"><summary>Rewritten script</summary><div class="detail">
        <ol class="sheet">${(a.rewrite || []).map((s) => html`<li><span>${s.beat}</span><div><p dir="auto">${s.spoken}</p></div></li>`)}</ol>
        <div class="row end"><button class="btn" data-copy="${(a.rewrite || []).map((s) => s.spoken).join('\n')}">${icon('copy')}Copy script</button></div>
      </div></details>
      <details class="fold"><summary>Script, format and lessons</summary><div class="detail">
        <ul class="clean">${(a.script?.notes || []).map((n) => html`<li>${n}</li>`)}</ul>
        <p><strong>Format: ${a.format?.detected}.</strong> ${a.format?.suggestion}</p>
        <div class="words">${(a.lessons || []).map((l) => html`<div class="word"><b>${l.area}</b><span>${l.lesson}<small>${l.evidence}</small></span></div>`)}</div>
      </div></details>
      <details class="fold"><summary>The script you posted</summary><div class="detail"><p class="posted" dir="auto">${r.script}</p></div></details>
    </div>`);

  page.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.copy) copy(button.dataset.copy);
    if ('delete' in button.dataset && (await confirmDialog('Delete this review?', 'The script, graph and lessons will be erased.', 'Delete'))) {
      guard(async () => {
        await api(`/reviews/${r.id}`, { method: 'DELETE' });
        toast('Deleted');
        await ctx.refreshMe();
        location.hash = '#/performance';
      });
    }
  });
}

export async function reviewView(page, ctx) {
  if (ctx.param === 'new' || !ctx.param) return newReview(page, ctx);
  let timer;
  let stopped = false;
  let shown = '';
  const load = async () => {
    const r = (await api(`/reviews/${Number(ctx.param)}`)).review;
    if (stopped || !ctx.alive()) return;
    if (r.status === 'done') {
      reviewResult(page, r, ctx);
      ctx.refreshMe().catch(() => {});
    } else if (r.status === 'failed') {
      mount(page, html`<div class="card empty"><h3>This review did not finish</h3><p>${r.error}</p><p>It has not been counted against your plan.</p>
        <button class="btn accent" data-again>Try again</button></div>`);
      $('[data-again]', page).addEventListener('click', () => {
        try { sessionStorage.setItem('review', JSON.stringify({ title: r.title, script: r.script, platform: r.platform })); } catch { /* ignore */ }
        location.hash = '#/review/new';
      });
    } else {
      if (shown !== r.status) {
        shown = r.status;
        mount(page, html`<div class="progress" role="status"><h2>${r.title}</h2><div class="track" aria-hidden="true"><i style="width:65%"></i></div>
          <p>Reading your graph against the script. Usually under a minute.</p></div>`);
      }
      timer = setTimeout(() => guard(load), 2500);
    }
  };
  await load();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
