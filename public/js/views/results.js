import { $, $$, api, html, mount, modal, onSubmit, guard, toast, confirmDialog, date } from '../ui.js';

const compact = (n) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const SOURCE = { bank: 'Hook bank', format: 'Format', creative: 'Creative', own: 'Your own' };

/** Hooks you posted and the views they got. This is what the tool learns from. */
export async function results(page, ctx) {
  const data = await api('/posts');
  if (!ctx.alive()) return;
  const { posts, stats, best, total_views: totalViews } = data;

  const row = (p) => html`<div class="card post">
    <div class="row between">
      <p class="hook-line" dir="auto">${p.hook}</p>
      <button class="icon-btn" data-delete="${p.id}" aria-label="Remove this post" title="Remove">×</button>
    </div>
    <div class="row">
      <span class="tag src-${p.source}">${p.source === 'format' && p.format_name ? `Format: ${p.format_name}` : SOURCE[p.source] || 'Creative'}</span>
      ${p.platform ? html`<span class="chip">${p.platform}</span>` : ''}
      <span class="muted">${date(p.created_at)}</span>
      ${p.posted_url ? html`<a href="${p.posted_url}" target="_blank" rel="noopener noreferrer">Open post</a>` : ''}
    </div>
    <form class="inline-form" data-post="${p.id}">
      <label class="field">Views<input name="views" maxlength="20" value="${p.views ? String(p.views) : ''}" placeholder="Example: 12k"></label>
      <button class="btn small" type="submit">Save</button>
    </form>
  </div>`;

  mount(page, html`
    <div class="page-head">
      <div><h1>Results</h1><p>Track the hooks you posted. Each result teaches the tool what works for you.</p></div>
      <button class="btn primary" data-add>Add a post</button>
    </div>
    ${posts.length
      ? html`
        <div class="figures">
          <div class="card"><b>${posts.length}</b><span>${posts.length === 1 ? 'post tracked' : 'posts tracked'}</span></div>
          <div class="card"><b>${compact(totalViews)}</b><span>views in total</span></div>
          <div class="card"><b>${best[0] ? compact(best[0].views) : '0'}</b><span>best single post</span></div>
        </div>
        ${stats.some((s) => s.measured)
          ? html`<div class="section"><h4>Where your views come from</h4><div class="card stack">
              ${stats.map((s) => html`<div class="row between"><span>${SOURCE[s.source] || s.source}</span>
                <span class="muted">${s.measured ? `${compact(s.average)} views on average, ${s.measured} ${s.measured === 1 ? 'post' : 'posts'}` : 'No views added yet'}</span></div>`)}
            </div></div>`
          : ''}
        <div class="section"><h4>Your posts</h4><div class="stack">${posts.map(row)}</div></div>`
      : html`<div class="card empty"><h3>Nothing tracked yet</h3>
          <p>After you post a hook from a run, press “I posted this” on it and add the views once you have them. The tool then favours the patterns that worked for you.</p>
          <a class="btn accent" href="#/history">Open a run</a></div>`}`);

  page.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-post]');
    if (!form) return;
    e.preventDefault();
    guard(async () => {
      await api(`/posts/${form.dataset.post}`, { method: 'PATCH', body: { views: form.elements.views.value } });
      toast('Views saved');
      ctx.reload();
    });
  });

  page.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.delete) {
      guard(async () => {
        if (!(await confirmDialog('Remove this post?', 'It stops counting towards what the tool learns about you.', 'Remove'))) return;
        await api(`/posts/${button.dataset.delete}`, { method: 'DELETE' });
        ctx.reload();
      });
    }
    if ('add' in button.dataset) {
      modal(
        html`<h2>Add a post</h2>
          <form class="stack">
            <label class="field">The hook you posted<textarea name="hook" required maxlength="300" style="min-height:80px"></textarea></label>
            <label class="field">Views (optional)<input name="views" maxlength="20" placeholder="Example: 1.2M"></label>
            <label class="field">Link to your post (optional)<input name="posted_url" maxlength="500" placeholder="https://www.instagram.com/reel/…"></label>
            <div class="row end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>
          </form>`,
        (dialog, close) =>
          onSubmit($('form', dialog), async (values) => {
            await api('/posts', { method: 'POST', body: values });
            close(true);
            toast('Saved');
            ctx.reload();
          })
      );
    }
  });
}
