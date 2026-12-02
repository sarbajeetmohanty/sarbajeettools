import { $, api, html, mount, modal, confirmDialog, copy, guard, toast, onSubmit, date } from '../ui.js';
import { radar, highlight } from '../charts.js';
import { watchButton } from '../video.js';

/** 1.2M, 850K, 1,200 */
const compact = (n) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

const platformChip = (p) => (p && p !== 'all' ? html`<span class="chip">${p}</span>` : html`<span class="chip">Both platforms</span>`);

const audienceChip = (v) =>
  v === 'global' ? html`<span class="chip green">Everyone</span>` : html`<span class="chip blue">Admins only</span>`;

const statusChip = (h) =>
  ({
    queued: html`<span class="chip">Waiting</span>`,
    analyzing: html`<span class="chip accent">Analysing…</span>`,
    failed: html`<span class="chip red">Failed</span>`,
    ready: html`<span class="chip accent">${h.category}</span>`,
  })[h.status || 'ready'];

/* ---------- Add hooks ---------- */

export async function addHooks(page) {
  const { formats } = await api('/formats');
  mount(page, html`
    <div class="page-head"><div>
      <h1>Add hooks</h1>
      <p>One per line. After a hook you can add its video link and its views, like <b>hook | link | 1.2M</b>. Several hooks with the same structure make a better template.</p>
    </div></div>
    <form class="card composer">
      <textarea name="text" required style="min-height:300px" aria-label="Hooks, one per line"
        placeholder="Nobody tells you this about saving money until you're 30 | https://www.instagram.com/reel/ABC123/ | 1.2M&#10;I tried waking up at 5am for 30 days. Here's what broke.&#10;https://youtube.com/shorts/XYZ789&#10;Stop doing this if you want your videos to be watched"></textarea>
      <div class="composer-meta"><span>Duplicates are skipped</span><span id="count">0 hooks</span></div>
      <fieldset class="pills"><legend>Which platform is it for?</legend><label><input type="radio" name="platform" value="all" ${'all' === 'all' ? 'checked' : ''}><span>Both</span></label><label><input type="radio" name="platform" value="Instagram Reels" ${'all' === 'Instagram Reels' ? 'checked' : ''}><span>Instagram Reels</span></label><label><input type="radio" name="platform" value="YouTube Shorts" ${'all' === 'YouTube Shorts' ? 'checked' : ''}><span>YouTube Shorts</span></label></fieldset>
      <fieldset class="mode">
        <legend>How should they be studied?</legend>
        <label class="check"><input type="radio" name="mode" value="separate" checked><span><b>Separately</b> Each hook gets its own template.</span></label>
        <label class="check"><input type="radio" name="mode" value="together"><span><b>Same structure</b> Study them together and build one template that fits all of them.</span></label>
      </fieldset>
      <div class="composer-opts">
        <label class="field">Reference video for lines without a link (optional)<input name="reference_url" maxlength="500" placeholder="https://www.instagram.com/reel/…"></label>
        <label class="field">Views, for lines without a number (optional)<input name="views" maxlength="20" placeholder="Example: 1.2M"></label>
        <label class="field">Format used in the video (optional)
          <select name="format_id"><option value="">No format</option>${formats.map((f) => html`<option value="${f.id}">${f.name}</option>`)}</select></label>
        <label class="field">Source or performance note (optional)<input name="note" maxlength="300" placeholder="Example: finance Reels, each above 1M views"></label>
      </div>
      <div class="composer-foot">
        <span class="muted">Next: choose who they are for</span>
        <button class="btn accent large" type="submit">Save hooks</button>
      </div>
    </form>`);

  const form = $('form', page);
  const box = form.elements.text;
  box.addEventListener('input', () => {
    const n = box.value.split('\n').filter((l) => l.trim() && !/^\s*(https?:\/\/|www\.)\S+\s*$/.test(l)).length;
    $('#count', page).textContent = `${n} ${n === 1 ? 'hook' : 'hooks'}`;
  });

  onSubmit(form, async ({ text, note, reference_url, mode, views, format_id, platform }) => {
    if (!text.trim()) throw new Error('Paste at least one hook.');
    const saved = await modal(
      html`<h2>Who are these hooks for?</h2>
        <div class="choices">
          <button class="choice" data-v="global"><b>Everyone</b><small>Default library. Used to write hooks for every user and every admin.</small></button>
          <button class="choice" data-v="admin"><b>Admins only</b><small>Private. Used only in runs made by the main admin and sub admins.</small></button>
        </div>`,
      (dialog, close) => {
        dialog.addEventListener('click', async (e) => {
          const choice = e.target.closest('[data-v]');
          if (!choice) return;
          const buttons = dialog.querySelectorAll('.choice');
          buttons.forEach((b) => (b.disabled = true));
          try {
            close(await api('/hooks', { method: 'POST', body: { text, note, reference_url, mode, views, format_id, platform, visibility: choice.dataset.v } }));
          } catch (error) {
            toast(error.message, 'bad');
            buttons.forEach((b) => (b.disabled = false));
          }
        });
      }
    );
    if (!saved) return;
    const parts = [saved.grouped ? `1 template from ${saved.grouped} hooks` : `${saved.added} saved`];
    if (saved.linked) parts.push(`${saved.linked} updated with the new details`);
    if (saved.duplicates) parts.push(`${saved.duplicates} already in the library`);
    if (saved.skipped) parts.push(`${saved.skipped} too short or too long`);
    toast(parts.join(', '));
    if (saved.added || saved.linked) location.hash = '#/library';
  });
}

/* ---------- Detail ---------- */

const section = (title, body) => (body ? html`<div class="block-text"><h4>${title}</h4>${body}</div>` : '');
const para = (title, value) => section(title, value ? html`<p>${value}</p>` : '');
const bullets = (title, list) => section(title, list?.length ? html`<ul class="clean">${list.map((x) => html`<li>${x}</li>`)}</ul>` : '');

const fold = (title, body, open) =>
  html`<details class="fold" ${open ? 'open' : ''}><summary>${title}</summary><div class="detail">${body}</div></details>`;
const tags = (title, list) =>
  section(title, list?.length ? html`<div class="row">${list.map((x) => html`<span class="chip wrap-text">${x}</span>`)}</div>` : '');

/** What happens on screen in the reference reel, and how to get it watched. */
function videoPanel(h, canEdit) {
  const v = h.video;
  const busy = ['queued', 'analyzing'].includes(h.video_status);
  const youtube = !!h.can_watch;
  return html`
    ${busy ? html`<div class="notice">Watching the reel. This takes about a minute. Close this and open it again to see the result.</div>` : ''}
    ${h.video_status === 'failed' && h.video_error ? html`<div class="notice">${h.video_error}</div>` : ''}
    ${v?.readable ? fold('What happens on screen', html`
      ${para('Opening line', v.opening_line)}${para('First seconds', v.first_seconds)}${para('Text on screen', v.on_screen_text)}
      ${para('Style', v.setup)}${para('Pace', v.pace)}${para('What stops the scroll', v.pattern_interrupt)}${para('Why people stay', v.why_it_holds)}
      ${bullets('How to shoot it', v.recreate)}`, true) : ''}
    ${v && !v.readable ? html`<div class="notice">The reel could not be seen clearly enough to judge.</div>` : ''}
    ${canEdit && !busy ? html`<div class="row">
      ${youtube ? html`<button class="btn small" data-act="watch">${v ? 'Watch again' : 'Watch the reel'}</button>` : ''}
      <label class="btn small">${v ? 'Upload another clip' : 'Upload a clip of the reel'}<input type="file" data-clip accept="video/mp4,video/quicktime,video/webm" hidden></label>
      <span class="muted">${youtube ? 'The reel is fetched from its link.' : 'Add a reel link, or upload a short clip (under 14 MB).'}</span></div>` : ''}`;
}

function analysisView(a, original) {
  return html`
    <div class="template big"><span>${a.template}</span><button class="btn small" data-copy="${a.template}">Copy</button></div>
    ${original && a.words?.length ? html`<p class="marked">${highlight(original, a.words)}</p>` : ''}
    <div class="split">
      <div class="stack">${para('Why it worked', a.why_it_worked)}${tags('Best for', a.best_for)}</div>
      ${radar(a.scores)}
    </div>
    ${a.words?.length ? fold('Word by word', html`<div class="words">${a.words.map((w) => html`<div class="word"><b>${w.phrase}</b><span><strong>${w.role}.</strong> ${w.why}<small>Swap: ${(w.swap_options || []).join(' · ')}</small></span></div>`)}</div>`) : ''}
    ${a.psychology?.length ? fold('Psychology', html`
      <div class="words">${a.psychology.map((p) => html`<div class="word"><b>${p.trigger}</b><span>${p.explanation}</span></div>`)}</div>
      ${para('Emotion', a.emotion)}${para('Curiosity gap', a.curiosity_gap)}`) : ''}
    ${a.formula?.length || a.placeholders?.length ? fold('Formula', html`
      ${a.formula?.length ? html`<div class="ladder">${a.formula.map((f) => html`<div class="rung"><h3>${f.part}</h3><p>${f.job}</p></div>`)}</div>` : ''}
      ${tags('Fixed wording, kept exactly', a.keep_exact)}
      ${section('Placeholders', a.placeholders?.length ? html`<div class="words">${a.placeholders.map((p) => html`<div class="word"><b>${p.name}</b><span>${p.meaning}${p.rules ? html`<small>Fits: ${p.rules}</small>` : ''}<small>Example: ${p.example}</small></span></div>`)}</div>` : '')}`) : ''}
    ${a.target_viewer || a.creative_angle ? fold('Audience and angle', html`${para('Target viewer', a.target_viewer)}${para('Broad appeal', a.broad_appeal)}${para('Creative angle', a.creative_angle)}`) : ''}
    ${a.examples?.length ? fold('Use it yourself', html`
      <div class="ladder">${a.examples.map((e) => html`<div class="rung"><span class="chip accent">${e.niche}</span><p class="line">“${e.hook}”</p></div>`)}</div>
      ${bullets('Steps', a.recreate_steps)}${para('Avoid when', a.avoid_when)}`) : ''}`;
}

async function openHook(id, admin, changed) {
  const { hook: h } = await api(`/hooks/${id}`);
  const formats = admin && h.canEdit ? (await api('/formats')).formats : [];
  const a = h.analysis;
  await modal(
    html`
      <h2>${admin ? (h.examples?.length > 1 ? (a?.template || h.text) : h.text) : a.template}</h2>
      ${admin ? html`<div class="row">${statusChip(h)}${audienceChip(h.visibility)}${platformChip(h.platform)}<span class="muted">Saved ${date(h.created_at)}</span></div>` : ''}
      ${admin && h.examples?.length > 1 ? section(`${h.examples.length} hooks with this structure`, html`<ul class="clean">${h.examples.map((x) => html`<li>${x.text}${x.link ? html` <a href="${x.link}" target="_blank" rel="noopener noreferrer">Video</a>` : ''}</li>`)}</ul>`) : ''}
      ${h.reference_url ? watchButton(h.reference_url) : ''}
      ${videoPanel(h, admin && h.canEdit)}
      ${h.views || h.format_name ? html`<div class="row">${h.views ? html`<span class="chip accent">${compact(h.views)} views</span>` : ''}${h.format_name ? html`<span class="chip">Format: ${h.format_name}</span>` : ''}</div>` : ''}
      ${h.source_note ? para('Note', h.source_note) : ''}
      ${h.error && h.status !== 'ready' ? html`<div class="notice">${h.error}</div>` : ''}
      <div class="detail">${a ? analysisView(a, admin && !(h.examples?.length > 1) ? h.text : '') : html`<p class="muted">The analysis will appear here once it is finished.</p>`}</div>
      ${admin && h.canEdit ? html`
        <form class="inline-form" data-reference>
          <label class="field">Reference video link<input name="reference_url" maxlength="500" value="${h.reference_url || ''}" placeholder="https://www.instagram.com/reel/…"></label>
          <button class="btn" type="submit">Save link</button></form>
        <form class="inline-form" data-details>
          <label class="field">Views<input name="views" maxlength="20" value="${h.views ? String(h.views) : ''}" placeholder="Example: 1.2M"></label>
          <label class="field">Format used<select name="format_id"><option value="">No format</option>${formats.map((f) => html`<option value="${f.id}" ${f.id === h.format_id ? 'selected' : ''}>${f.name}</option>`)}</select></label>
          <label class="field">Platform<select name="platform">${[['all', 'Both platforms'], ['Instagram Reels', 'Instagram Reels'], ['YouTube Shorts', 'YouTube Shorts']].map(([v, name]) => html`<option value="${v}" ${v === (h.platform || 'all') ? 'selected' : ''}>${name}</option>`)}</select></label>
          <button class="btn" type="submit">Save details</button></form>
        ${a && h.status === 'ready' ? html`<form class="stack" data-template>
          <label class="field">Edit template<textarea name="template" maxlength="800" required style="min-height:80px">${a.template}</textarea></label>
          <div class="row end"><button class="btn small" type="submit">Save template</button></div></form>` : ''}
        <div class="row end">
          <button class="btn danger" data-act="delete">Delete</button>
          <button class="btn" data-act="reanalyse">Analyse again</button>
          <button class="btn primary" data-act="visibility">${h.visibility === 'global' ? 'Move to Admins only' : 'Share with Everyone'}</button>
        </div>` : ''}`,
    (dialog, close) => {
      const done = (message) => {
        close();
        toast(message);
        changed();
      };
      const linkForm = $('[data-reference]', dialog);
      if (linkForm) {
        onSubmit(linkForm, async (values) => {
          await api(`/hooks/${id}`, { method: 'PATCH', body: values });
          done('Video link saved');
        });
      }
      const clipInput = $('[data-clip]', dialog);
      if (clipInput) {
        clipInput.addEventListener('change', () =>
          guard(async () => {
            const file = clipInput.files[0];
            if (!file) return;
            if (file.size > 14 * 1024 * 1024) throw new Error('The clip is too large. Keep it under 14 MB, or trim it to the first 15 seconds.');
            const data = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
              reader.onerror = () => reject(new Error('The clip could not be read.'));
              reader.readAsDataURL(file);
            });
            await api(`/hooks/${id}/clip`, { method: 'POST', body: { mime: file.type, data } });
            done('Watching the reel. Open the hook again in a minute.');
          })
        );
      }
      const detailsForm = $('[data-details]', dialog);
      if (detailsForm) {
        onSubmit(detailsForm, async (values) => {
          await api(`/hooks/${id}`, { method: 'PATCH', body: values });
          done('Details saved');
        });
      }
      const form = $('[data-template]', dialog);
      if (form) {
        onSubmit(form, async ({ template }) => {
          await api(`/hooks/${id}`, { method: 'PATCH', body: { template } });
          done('Template saved');
        });
      }
      dialog.addEventListener('click', async (e) => {
        const button = e.target.closest('button');
        if (!button) return;
        if (button.dataset.copy) copy(button.dataset.copy);
        const act = button.dataset.act;
        if (act === 'visibility') {
          guard(async () => {
            await api(`/hooks/${id}`, { method: 'PATCH', body: { visibility: h.visibility === 'global' ? 'admin' : 'global' } });
            done('Audience updated');
          });
        }
        if (act === 'watch') {
          guard(async () => {
            await api(`/hooks/${id}/watch`, { method: 'POST' });
            done('Watching the reel. Open the hook again in a minute.');
          });
        }
        if (act === 'reanalyse') {
          guard(async () => {
            await api(`/hooks/${id}/reanalyse`, { method: 'POST' });
            done('Queued for analysis');
          });
        }
        if (act === 'delete' && (await confirmDialog('Delete this hook?', 'The hook and its analysis will be removed permanently.', 'Delete'))) {
          guard(async () => {
            await api(`/hooks/${id}`, { method: 'DELETE' });
            done('Hook deleted');
          });
        }
      });
    },
    { wide: true }
  );
}

/* ---------- Library ---------- */

export async function library(page, ctx) {
  const admin = ctx.state.user.permissions.admin;
  const filters = { q: '', visibility: '', category: '', page: 1 };
  let timer;
  let typing;
  let request = 0;
  let stopped = false;

  mount(page, html`
    <div class="page-head">
      <div><h1>${admin ? html`Hook library` : html`Proven templates`}</h1>
        </div>
      ${admin ? html`<a class="btn primary" href="#/add">Add hooks</a>` : ''}
    </div>
    <div id="notice"></div>
    <div class="filters ${admin ? '' : 'two'}">
      <input type="search" name="q" placeholder="Search" aria-label="Search">
      ${admin ? html`<select name="visibility" aria-label="Audience"><option value="">All audiences</option><option value="global">Everyone</option><option value="admin">Admins only</option></select>` : ''}
      <select name="category" aria-label="Pattern"><option value="">All patterns</option></select>
    </div>
    <div id="items"></div>`);

  const load = async () => {
    clearTimeout(timer);
    const mine = ++request;
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    const data = await api(`/hooks?${query}`);
    if (stopped || mine !== request || !ctx.alive()) return;
    if (data.page > data.pages) {
      filters.page = data.pages;
      return load();
    }

    const select = $('[name="category"]', page);
    if (document.activeElement !== select) {
      mount(select, html`<option value="">All patterns</option>${data.categories.map((c) => html`<option value="${c.category}" ${c.category === filters.category ? 'selected' : ''}>${c.category} (${c.n})</option>`)}`);
    }

    const waiting = (data.counts?.queued || 0) + (data.counts?.analyzing || 0);
    const failed = data.counts?.failed || 0;
    mount($('#notice', page), html`
      ${waiting ? html`<div class="notice">Reverse engineering ${waiting} ${waiting === 1 ? 'hook' : 'hooks'}. ${data.counts.ready || 0} ready. This page updates by itself.</div>` : ''}
      ${failed ? html`<div class="notice row between"><span>${failed} could not be analysed.</span><button class="btn small" data-retry>Retry failed</button></div>` : ''}
      ${data.counts?.watchable ? html`<div class="notice row between"><span>${data.counts.watchable} saved YouTube ${data.counts.watchable === 1 ? 'reel' : 'reels'} can be watched to learn what happens on screen. Up to 20 at a time.</span><button class="btn small" data-watch-all>Watch them</button></div>` : ''}`);

    mount($('#items', page), data.hooks.length
      ? html`<div class="grid-2">${data.hooks.map((h) => html`<button class="card tile" data-id="${h.id}">
            <span class="tpl">${h.template || h.text}</span>
            ${admin && h.template ? html`<span class="orig">“${h.text}”</span>` : ''}
            <span class="row">${statusChip(h)}${admin ? audienceChip(h.visibility) : ''}${admin ? platformChip(h.platform) : ''}${h.score ? html`<span class="chip">Score ${h.score}</span>` : ''}${h.reference_url ? html`<span class="chip">▶ Video</span>` : ''}${h.examples > 1 ? html`<span class="chip">${h.examples} hooks</span>` : ''}${h.views ? html`<span class="chip">${compact(h.views)} views</span>` : ''}${h.format_name ? html`<span class="chip">${h.format_name}</span>` : ''}</span>
          </button>`)}</div>
          ${data.pages > 1 ? html`<div class="pager">
            <button class="btn small" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>Previous</button>
            <span>${data.page} / ${data.pages}</span>
            <button class="btn small" data-page="${data.page + 1}" ${data.page >= data.pages ? 'disabled' : ''}>Next</button></div>` : ''}`
      : html`<div class="card empty"><h3>${filters.q || filters.category || filters.visibility ? 'No matches' : 'The library is empty'}</h3>
          <p>${admin ? 'Add hooks that have worked and they will be dissected here.' : 'Templates will appear here soon.'}</p></div>`);

    if (waiting) timer = setTimeout(() => guard(load), 4000);
  };

  page.addEventListener('input', (e) => {
    if (!e.target.matches('.filters input')) return;
    clearTimeout(typing);
    typing = setTimeout(() => {
      filters.q = e.target.value.trim();
      filters.page = 1;
      guard(load);
    }, 350);
  });
  page.addEventListener('change', (e) => {
    if (!e.target.matches('.filters select')) return;
    filters[e.target.name] = e.target.value;
    filters.page = 1;
    guard(load);
  });
  page.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.id) guard(() => openHook(button.dataset.id, admin, () => guard(load)));
    if (button.dataset.page) {
      filters.page = Number(button.dataset.page);
      guard(load);
    }
    if ('watchAll' in button.dataset) {
      guard(async () => {
        const { queued } = await api('/hooks-watch', { method: 'POST' });
        toast(queued ? `Watching ${queued} reels, one at a time` : 'Nothing to watch');
        await load();
      });
    }
    if ('retry' in button.dataset) {
      guard(async () => {
        const { retried } = await api('/hooks-retry-failed', { method: 'POST' });
        toast(retried ? `Retrying ${retried}` : 'You can only retry hooks you saved.');
        await load();
      });
    }
  });

  await load();
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(typing);
  };
}
