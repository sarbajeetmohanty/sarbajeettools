import { $, api, html, mount, modal, onSubmit, guard, toast, confirmDialog, date } from '../ui.js';
import { icon } from '../icons.js';

/** Notes on what works. They are used whenever hooks and scripts are written. */
export async function observations(page, ctx) {
  const admin = ctx.state.user.permissions.admin;
  let list = [];

  const card = (o) => html`<article class="card obs" data-id="${o.id}">
    <p dir="auto">${o.body}</p>
    <div class="row between">
      <span class="muted">${o.scope === 'global' ? 'For everyone' : 'Just for me'} · ${o.platform && o.platform !== 'all' ? o.platform : 'Both platforms'} · ${date(o.created_at)}</span>
      ${o.canEdit ? html`<span class="row"><button class="btn small" data-edit>Edit</button><button class="btn small danger" data-remove>Delete</button></span>` : ''}
    </div>
  </article>`;

  const draw = () => {
    const mine = list.filter((o) => o.scope === 'private');
    const shared = list.filter((o) => o.scope === 'global');
    mount($('#obs-mine', page), mine.length ? html`<div class="stack">${mine.map(card)}</div>` : html`<p class="muted">Nothing here yet.</p>`);
    mount($('#obs-shared', page), shared.length ? html`<div class="stack">${shared.map(card)}</div>` : html`<p class="muted">Nothing here yet.</p>`);
  };

  const load = async () => {
    list = (await api('/observations')).observations;
    if (ctx.alive()) draw();
  };

  mount(page, html`
    <div class="page-head"><h1>Observations</h1></div>
    <form class="card stack" id="obs-form">
      <p class="muted">Paste what you have seen working: what holds viewers, which openings, words or formats do well, what to avoid. Every hook and script is written with these in mind.</p>
      <label class="field">Observation<textarea name="body" required minlength="10" maxlength="1500" style="min-height:110px"
        placeholder="Example: Hooks that start with a rupee amount and a time limit keep people past 3 seconds on my finance reels."></textarea></label>
      <fieldset class="pills"><legend>Which platform is it for?</legend><label><input type="radio" name="platform" value="all" ${'all' === 'all' ? 'checked' : ''}><span>Both</span></label><label><input type="radio" name="platform" value="Instagram Reels" ${'all' === 'Instagram Reels' ? 'checked' : ''}><span>Instagram Reels</span></label><label><input type="radio" name="platform" value="YouTube Shorts" ${'all' === 'YouTube Shorts' ? 'checked' : ''}><span>YouTube Shorts</span></label></fieldset>
      ${admin ? html`<fieldset class="pills"><legend>Who is it for?</legend>
        <label><input type="radio" name="scope" value="private" checked><span>Just for me</span></label>
        <label><input type="radio" name="scope" value="global"><span>For everyone</span></label>
      </fieldset>` : ''}
      <div class="row end"><button class="btn accent" type="submit">Save observation</button></div>
    </form>
    <div class="section"><h4>Yours</h4><div id="obs-mine"></div></div>
    <div class="section"><h4>From the team</h4><div id="obs-shared"></div></div>`);

  onSubmit($('#obs-form', page), async (values) => {
    await api('/observations', { method: 'POST', body: { body: values.body, scope: values.scope || 'private', platform: values.platform || 'all' } });
    $('#obs-form', page).reset();
    toast('Saved. It is used from the next run');
    await load();
  });

  page.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    const id = button?.closest('[data-id]')?.dataset.id;
    const o = id && list.find((x) => String(x.id) === id);
    if (!o) return;
    if ('remove' in button.dataset && (await confirmDialog('Delete this observation?', 'New hooks and scripts will stop using it.', 'Delete'))) {
      guard(async () => {
        await api(`/observations/${o.id}`, { method: 'DELETE' });
        toast('Deleted');
        await load();
      });
    }
    if ('edit' in button.dataset) {
      modal(
        html`<h2>Edit observation</h2><form class="stack">
          <label class="field">Observation<textarea name="body" required minlength="10" maxlength="1500" style="min-height:140px">${o.body}</textarea></label>
          <fieldset class="pills"><legend>Which platform is it for?</legend><label><input type="radio" name="platform" value="all" ${(o.platform || 'all') === 'all' ? 'checked' : ''}><span>Both</span></label><label><input type="radio" name="platform" value="Instagram Reels" ${(o.platform || 'all') === 'Instagram Reels' ? 'checked' : ''}><span>Instagram Reels</span></label><label><input type="radio" name="platform" value="YouTube Shorts" ${(o.platform || 'all') === 'YouTube Shorts' ? 'checked' : ''}><span>YouTube Shorts</span></label></fieldset>
          <div class="row end"><button class="btn accent" type="submit">Save</button></div></form>`,
        (dialog, close) =>
          onSubmit($('form', dialog), async (values) => {
            await api(`/observations/${o.id}`, { method: 'PATCH', body: { body: values.body, platform: values.platform || 'all' } });
            close();
            toast('Saved');
            await load();
          })
      );
    }
  });

  await load();
}
