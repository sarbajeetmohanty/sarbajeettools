import { $, api, html, mount, guard, toast, copy, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { timestamped, plain, srt, vtt, length, span, download, csv } from '../subtitles.js';
import { docx } from '../docx.js';

const IG = /instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p|tv)\/[\w-]+/i;
const ACTIVE = new Set(['queued', 'scraping', 'transcribing']);
const STATUS = { queued: 'Working', scraping: 'Working', transcribing: 'Working', done: 'Done', failed: 'Failed' };

const read = (key, fallback) => {
  try {
    return localStorage.getItem(`hs:tx:${key}`) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(`hs:tx:${key}`, value);
  } catch {
    /* private mode: the choice just is not remembered */
  }
};

/** Reel transcripts: paste links, get the script with timestamps, copy or export it. */
export async function transcribe(page, ctx) {
  let list = [];
  let showTimes = read('times', '0') === '1';
  let language = read('lang', 'original');
  const converting = new Set();
  let timer = null;

  const lines = (t) => (language === 'hinglish' && t.hinglish ? t.hinglish : null);

  // The text shown, copied and exported follows the two choices at the top.
  const textOf = (t) => {
    if (!t.cues.length) return t.text;
    const alt = lines(t);
    if (showTimes) return timestamped(t.cues, alt);
    return alt ? plain(t.cues, alt) : t.text;
  };

  // One reel as Word paragraphs: with timestamps when they are switched on, otherwise as plain lines.
  const wordItem = (t) => {
    const alt = lines(t);
    const rows = t.cues.length
      ? t.cues.map((c, i) => ({ time: showTimes ? span(c) : '', text: alt ? alt[i] : c.text }))
      : [{ time: '', text: t.text }];
    return { title: t.shortId, url: t.url, hook: t.hook, cta: t.cta, lines: rows };
  };

  const card = (t) => {
    const waiting = language === 'hinglish' && t.status === 'done' && t.cues.length && !t.hinglish;
    return html`<article class="card tx" data-id="${t.id}">
      <div class="row between">
        <span class="row"><a class="link" href="${t.url}" target="_blank" rel="noopener noreferrer">${t.shortId}</a>
          <span class="chip ${t.status === 'done' ? 'green' : t.status === 'failed' ? 'red' : ''}">${STATUS[t.status]}</span>
          ${t.status === 'done' && t.engine === 'gemini' ? html`<span class="chip" title="Add a Groq key to get exact timestamps">Approximate timing</span>` : ''}
        </span>
        <span class="row">
          ${t.status === 'done' ? html`<button class="btn small" data-act="copy">${icon('copy')}Copy</button>
            <button class="btn small" data-act="txt">TXT</button>
            <button class="btn small" data-act="docx">Word</button>
            ${t.cues.length ? html`<button class="btn small" data-act="srt">SRT</button><button class="btn small" data-act="vtt">VTT</button>` : ''}` : ''}
          ${t.status === 'failed' ? html`<button class="btn small accent" data-act="retry">Retry</button>` : ''}
          ${!ACTIVE.has(t.status) ? html`<button class="btn small danger" data-act="delete">Delete</button>` : ''}
        </span>
      </div>
      ${t.status === 'done'
        ? html`<p class="tx-text" dir="auto">${waiting ? 'Converting to Hinglish…' : textOf(t)}</p>`
        : t.status === 'failed'
          ? html`<p class="tx-error">${t.error}</p>`
          : html`<p class="muted">Working on it…</p>`}
    </article>`;
  };

  const summary = () => {
    const done = list.filter((t) => t.status === 'done').length;
    const failed = list.filter((t) => t.status === 'failed').length;
    const active = list.length - done - failed;
    const share = list.length ? ((done + failed) / list.length) * 100 : 0;
    return { done, failed, active, share };
  };

  const draw = () => {
    const s = summary();
    mount($('#tx-top', page), list.length
      ? html`<div class="card stack">
          <div class="row between"><b>${s.done + s.failed} of ${list.length} finished</b>
            <span class="muted">${s.done} done${s.failed ? ` · ${s.failed} failed` : ''}${s.active ? ` · ${s.active} working` : ''}</span></div>
          <div class="meter ${s.share >= 100 ? 'full' : ''}"><i style="width:${s.share}%"></i></div>
          <div class="row">
            <button class="btn small" data-bulk="copy" ${s.done ? '' : 'disabled'}>${icon('copy')}Copy all</button>
            <button class="btn small" data-bulk="docx" ${s.done ? '' : 'disabled'}>Export Word</button>
            <button class="btn small" data-bulk="csv" ${s.done ? '' : 'disabled'}>Export CSV</button>
            <button class="btn small" data-bulk="txt" ${s.done ? '' : 'disabled'}>Export TXT</button>
            ${s.failed ? html`<button class="btn small accent" data-bulk="retry">Retry failed (${s.failed})</button>` : ''}
            <button class="btn small danger" data-bulk="clear" ${s.done + s.failed ? '' : 'disabled'}>Delete finished</button>
          </div></div>`
      : '');
    mount($('#tx-list', page), list.length ? html`<div class="stack">${list.map(card)}</div>` : html`<div class="card empty"><h3>No transcripts yet</h3><p>Paste a reel link above and press Transcribe.</p></div>`);
    wantHinglish();
  };

  const poll = async () => {
    try {
      list = (await api('/transcripts')).transcripts;
    } catch (error) {
      if (error.status === 401) return;
    }
    if (!ctx.alive()) return;
    draw();
    schedule();
  };

  // Poll quickly while anything is running, and stop when nothing is.
  const schedule = () => {
    clearTimeout(timer);
    if (list.some((t) => ACTIVE.has(t.status))) timer = setTimeout(poll, 2000);
  };

  // Hinglish is made on demand, once per reel, one line per timestamp.
  function wantHinglish() {
    if (language !== 'hinglish') return;
    for (const t of list) {
      if (t.status !== 'done' || !t.cues.length || t.hinglish || converting.has(t.id)) continue;
      converting.add(t.id);
      api(`/transcripts/${t.id}/hinglish`, { method: 'POST' })
        .then((fresh) => {
          const i = list.findIndex((x) => x.id === fresh.id);
          if (i >= 0) list[i] = fresh;
        })
        .catch((error) => {
          toast(error.message, 'bad');
          language = 'original';
          write('lang', language);
          const radio = page.querySelector('input[name="lang"][value="original"]');
          if (radio) radio.checked = true;
        })
        .finally(() => {
          converting.delete(t.id);
          if (ctx.alive()) draw();
        });
    }
  }

  mount(page, html`
    <div class="page-head"><div><h1>Reel transcripts</h1>
      <p>Paste Instagram reel links. Get the script with timestamps, in the original language or as Hinglish.</p></div></div>
    <form class="card stack" id="tx-form">
      <label class="field">Reel links, one per line
        <textarea name="urls" required style="min-height:130px" placeholder="https://www.instagram.com/reel/XXXXXXXXXXX/"></textarea></label>
      <div class="row between">
        <span class="muted" id="tx-count">0 valid links</span>
        <button class="btn accent" type="submit">Transcribe</button>
      </div>
    </form>
    <div class="section row between">
      <fieldset class="pills"><legend>Timestamps</legend>
        <label><input type="radio" name="times" value="0" ${showTimes ? '' : 'checked'}><span>Without</span></label>
        <label><input type="radio" name="times" value="1" ${showTimes ? 'checked' : ''}><span>With</span></label></fieldset>
      <fieldset class="pills"><legend>Language</legend>
        <label><input type="radio" name="lang" value="original" ${language === 'original' ? 'checked' : ''}><span>Original</span></label>
        <label><input type="radio" name="lang" value="hinglish" ${language === 'hinglish' ? 'checked' : ''}><span>Hinglish</span></label></fieldset>
    </div>
    <div class="section stack"><div id="tx-top"></div><div id="tx-list"></div></div>`);

  const form = $('#tx-form', page);
  const validLinks = () => [...new Set(form.elements.urls.value.split(/[\s,]+/).filter((u) => IG.test(u)))];
  form.elements.urls.addEventListener('input', () => {
    const n = validLinks().length;
    $('#tx-count', page).textContent = `${n} valid link${n === 1 ? '' : 's'}`;
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    guard(async () => {
      const links = validLinks();
      if (!links.length) return toast('Paste at least one Instagram reel link.', 'bad');
      const res = await api('/transcripts', { method: 'POST', body: { urls: links } });
      if (res.reused) toast(`${res.reused} link${res.reused === 1 ? ' was' : 's were'} already transcribed. Reused, nothing spent.`);
      form.reset();
      $('#tx-count', page).textContent = '0 valid links';
      await poll();
    });
  });

  page.addEventListener('change', (e) => {
    if (e.target.name === 'times') {
      showTimes = e.target.value === '1';
      write('times', e.target.value);
      draw();
    }
    if (e.target.name === 'lang') {
      language = e.target.value;
      write('lang', language);
      draw();
    }
  });

  page.addEventListener('click', async (e) => {
    const bulk = e.target.closest('[data-bulk]')?.dataset.bulk;
    if (bulk) {
      const done = list.filter((t) => t.status === 'done');
      if (bulk === 'copy') {
        copy(done.map((t) => `# ${t.shortId}\n${t.url}\n\n${textOf(t)}\n`).join('\n---\n\n'));
      } else if (bulk === 'docx') {
        download('reel-transcripts.docx', docx('Reel transcripts', done.map(wordItem)), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      } else if (bulk === 'txt') {
        download('reel-transcripts.txt', done.map((t) => `# ${t.shortId}\n${t.url}\n\n${textOf(t)}\n`).join('\n---\n\n'), 'text/plain;charset=utf-8');
      } else if (bulk === 'csv') {
        download('reel-transcripts.csv', csv(done.map((t) => [t.url, length(t.cues), showTimes ? timestamped(t.cues, null) || t.text : t.text, t.hinglish ? (showTimes ? timestamped(t.cues, t.hinglish) : t.hinglish.join(' ')) : '', t.hook, t.cta])), 'text/csv;charset=utf-8');
      } else if (bulk === 'retry') {
        guard(async () => {
          await Promise.all(list.filter((t) => t.status === 'failed').map((t) => api(`/transcripts/${t.id}/retry`, { method: 'POST' })));
          await poll();
        });
      } else if (bulk === 'clear' && (await confirmDialog('Delete finished transcripts?', 'Done and failed transcripts are removed. Anything still running is kept.', 'Delete'))) {
        guard(async () => {
          await api('/transcripts', { method: 'DELETE' });
          await poll();
        });
      }
      return;
    }
    const button = e.target.closest('[data-act]');
    const t = button && list.find((x) => String(x.id) === button.closest('[data-id]')?.dataset.id);
    if (!t) return;
    const act = button.dataset.act;
    if (act === 'copy') copy(textOf(t));
    if (act === 'txt') download(`${t.shortId}.txt`, textOf(t) + '\n', 'text/plain;charset=utf-8');
    if (act === 'docx') download(`${t.shortId}.docx`, docx(t.shortId, [wordItem(t)]), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    if (act === 'srt') download(`${t.shortId}.srt`, srt(t.cues, lines(t)), 'application/x-subrip');
    if (act === 'vtt') download(`${t.shortId}.vtt`, vtt(t.cues, lines(t)), 'text/vtt');
    if (act === 'retry') guard(async () => { await api(`/transcripts/${t.id}/retry`, { method: 'POST' }); await poll(); });
    if (act === 'delete') guard(async () => { await api(`/transcripts/${t.id}`, { method: 'DELETE' }); await poll(); });
  });

  await poll();
  return () => clearTimeout(timer);
}
