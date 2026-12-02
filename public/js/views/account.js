import { $, $$, api, html, mount, modal, onSubmit, guard, toast } from '../ui.js';

export async function account(page, ctx) {
  const { plans } = await api('/plans');
  const { creator } = await api('/account/creator');
  const { review } = await api('/my-review');
  await ctx.refreshMe();
  if (!ctx.alive()) return;
  const { user } = ctx.state;
  const admin = user.permissions.admin;
  const wanted = plans.find((p) => p.id === user.requestedPlan);

  const planCard = (p) => {
    const mine = p.id === user.plan.id;
    const asked = p.id === user.requestedPlan;
    return html`<div class="card plan-card ${mine ? 'current' : ''}">
      <div class="row between"><h3>${p.name}</h3>${mine ? html`<span class="chip accent">Your plan</span>` : asked ? html`<span class="chip blue">Requested</span>` : ''}</div>
      <div><span class="amount">${p.price_label}</span>${p.price_usd_label && p.price_usd_label !== p.price_label ? html`<div class="muted">${p.price_usd_label}</div>` : ''}</div>
      <ul class="clean"><li>${p.monthly_limit.toLocaleString()} runs a month</li><li>Up to ${p.max_input_chars.toLocaleString()} characters</li>
        ${p.deep_research ? html`<li>Deep research</li>` : ''}${p.library_access ? html`<li>Template library</li>` : ''}</ul>
      ${mine ? '' : asked
        ? html`<button class="btn" data-plan="">Cancel request</button>`
        : html`<button class="btn primary" data-plan="${p.id}">Request ${p.name}</button>`}
    </div>`;
  };

  mount(page, html`
    <div class="page-head"><div><h1>Account</h1><p>${user.name} · ${user.email}</p></div></div>
    ${admin
      ? html`<div class="card">You are ${user.role === 'owner' ? 'the main admin' : 'a sub admin'}. Runs are unlimited.</div>`
      : html`<div class="section" style="margin-top:0"><h4>Plan</h4>
          ${wanted ? html`<div class="notice">You asked to move to ${wanted.name}. An admin will review it. Online payment is not available yet.</div>` : ''}
          <div class="grid-2">${plans.map(planCard)}</div></div>`}

    <div class="section"><h4>Rate this tool</h4>
      <form class="card stack" id="feedback">
        <p class="muted">Your honest rating. It may be shown on the website with your first name only.</p>
        <label class="field">Stars<select name="rating">${[5, 4, 3, 2, 1].map((n) => html`<option value="${n}" ${review && review.rating === n ? 'selected' : ''}>${n} ${n === 1 ? 'star' : 'stars'}</option>`)}</select></label>
        <label class="field">What happened when you used it? (optional)<textarea name="message" maxlength="400" style="min-height:90px">${review ? review.message : ''}</textarea></label>
        <div class="row"><button class="btn primary" type="submit">${review ? 'Update review' : 'Send review'}</button></div>
      </form>
    </div>

    <div class="section"><h4>Creator profile</h4>
      <form class="card stack creator-form" id="creator">
        <p class="muted">Every run uses this, so hooks fit your audience and sound like you.</p>
        <label class="field">What you make videos about<input name="niche" maxlength="120" value="${creator.niche}" placeholder="Example: personal finance for first-job earners"></label>
        <label class="field">Who watches<input name="audience" maxlength="200" value="${creator.audience}" placeholder="Example: 22 to 30 year olds in Indian metros, salaried, saving nothing"></label>
        <label class="field">How you sound<input name="voice" maxlength="300" value="${creator.voice}" placeholder="Example: blunt, a little funny, talks like a friend, short sentences"></label>
        <label class="field">Your best hooks, one per line (up to 8)<textarea name="best_hooks" style="min-height:120px" placeholder="The hooks of your videos that did best">${creator.best_hooks.join('\n')}</textarea></label>
        <label class="field">Words and styles to avoid<input name="avoid" maxlength="200" placeholder="Example: no emojis, never say 'guys'" value="${creator.avoid}"></label>
        <div class="row end"><button class="btn primary" type="submit">Save profile</button></div>
      </form>
    </div>

    <div class="section"><h4>Change password</h4>
      <form class="card stack narrow-form" id="password">
        <label class="field">Current password<input name="current" type="password" required autocomplete="current-password"></label>
        <label class="field">New password (10+ characters)<input name="next" type="password" required minlength="10" autocomplete="new-password"></label>
        <button class="btn primary" type="submit">Update password</button>
      </form>
    </div>

    <div class="section"><h4>Your data</h4>
      <div class="card row between">
        <div><h3>Download your data</h3><p class="muted">Your profile, runs and reviews, as a JSON file.</p></div>
        <a class="btn" href="/api/account/export" download>Download</a>
      </div>
    </div>
    ${user.role === 'owner' ? '' : html`<div class="section">
      <div class="card row between danger-zone">
        <div><h3>Delete account</h3><p class="muted">Removes your account and run history permanently.</p></div>
        <button class="btn danger" data-delete-account>Delete account</button>
      </div>
    </div>`}`);

  onSubmit($('#feedback', page), async (values) => {
    await api('/my-review', { method: 'POST', body: { rating: Number(values.rating), message: values.message } });
    toast('Thank you. Your review is saved');
  });

  onSubmit($('#creator', page), async (values) => {
    await api('/account/creator', { method: 'PATCH', body: values });
    toast('Profile saved');
  });

  const form = $('#password', page);
  onSubmit(form, async (values) => {
    await api('/account/password', { method: 'POST', body: values });
    form.reset();
    toast('Password updated');
  });

  $$('[data-plan]', page).forEach((button) =>
    button.addEventListener('click', () =>
      guard(async () => {
        button.disabled = true;
        try {
          await api('/account/plan-request', { method: 'POST', body: { plan_id: button.dataset.plan || null } });
          toast(button.dataset.plan ? 'Request sent' : 'Request cancelled');
          ctx.reload();
        } finally {
          button.disabled = false;
        }
      })
    )
  );

  $('[data-delete-account]', page)?.addEventListener('click', () =>
    modal(
      html`<h2>Delete your account?</h2>
        <p class="muted">This cannot be undone. Your runs and profile will be removed.</p>
        <form class="stack">
          <label class="field">Enter your password to confirm<input name="password" type="password" required autocomplete="current-password"></label>
          <div class="row end"><button type="button" class="btn" data-close>Keep account</button><button class="btn danger" type="submit">Delete permanently</button></div>
        </form>`,
      (dialog, close) =>
        onSubmit($('form', dialog), async (values) => {
          await api('/account/delete', { method: 'POST', body: values });
          close();
          toast('Your account was deleted');
          await ctx.signedOut();
        })
    )
  );
}
