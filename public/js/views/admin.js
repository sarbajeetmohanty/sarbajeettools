import { $, $$, api, html, mount, modal, onSubmit, guard, toast, confirmDialog, date } from '../ui.js';

/* ---------- Overview ---------- */

export async function overview(page, ctx) {
  const d = await api('/admin/overview');
  if (!ctx.alive()) return;
  const stat = (value, text) => html`<div class="card stat"><b>${value}</b><span>${text}</span></div>`;
  const g = d.gemini;
  mount(page, html`
    <div class="page-head"><h1>Overview</h1></div>
    ${d.planRequests && ctx.state.user.permissions.manageUsers ? html`<div class="notice">${d.planRequests} ${d.planRequests === 1 ? 'person is' : 'people are'} asking to change plan. <a href="#/users">Review requests</a></div>` : ''}
    ${d.hooksReady ? '' : html`<div class="notice">No hooks are analysed yet. <a href="#/add">Add hooks</a> so results can follow patterns that worked.</div>`}
    <div class="cols">
      ${stat(d.hooksReady, 'Hooks analysed')}
      ${stat(d.hooksGlobal, 'Shared with everyone')}
      ${stat(d.runsThisMonth, 'Runs this month')}
      ${stat(d.users, 'Users')}
      ${stat(d.admins, 'Admins')}
    </div>
    <div class="section"><h4>Users by plan</h4><div class="cols">${d.planMix.map((p) => stat(p.n, p.name))}</div></div>
    <div class="section"><h4>AI engine</h4><div class="card stack">
      <p>${g.keys} Gemini keys loaded · ${g.rejectedKeys} rejected since the last restart · Live web search: ${g.liveSearch}</p>
      <div class="row">${g.models.map((m) => html`<span class="chip ${m.state === 'ready' ? 'green' : m.state === 'busy' ? 'accent' : 'red'}">${m.name} · ${m.state}</span>`)}</div>
    </div></div>`);
}

/* ---------- Team and users ---------- */

const ROLE = { owner: 'Main admin', admin: 'Sub admin', user: 'User' };

export async function users(page, ctx) {
  const me = ctx.state.user;
  const owner = me.permissions.manageTeam;
  const { plans } = await api('/plans');
  if (!ctx.alive()) return;
  let list = [];
  let search = '';
  let typing;

  mount(page, html`
    <div class="page-head"><div><h1>${owner ? html`Team & users` : 'Users'}</h1>
      </div>
      <button class="btn primary" data-new>Add person</button></div>
    <div class="filters one"><input type="search" placeholder="Search name or email" aria-label="Search"></div>
    <div id="table"></div>`);

  const planOptions = (current) => plans.map((p) => html`<option value="${p.id}" ${p.id === current ? 'selected' : ''}>${p.name}</option>`);

  const row = (u) => {
    const locked = u.role === 'owner' || (u.role === 'admin' && !owner);
    return html`<tr data-id="${u.id}">
      <td><b>${u.name}</b><small>${u.email}</small></td>
      <td>${locked || !owner ? ROLE[u.role] : html`<select data-field="role" aria-label="Role">
        <option value="user" ${u.role === 'user' ? 'selected' : ''}>User</option>
        <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Sub admin</option></select>`}
        ${owner && u.role === 'admin' ? html`
          <label class="check"><input type="checkbox" data-field="can_manage_users" ${u.can_manage_users ? 'checked' : ''}> Manage users</label>
          <label class="check"><input type="checkbox" data-field="can_manage_library" ${u.can_manage_library ? 'checked' : ''}> Manage all hooks</label>` : ''}</td>
      <td>${u.role !== 'user' ? html`<small>Unlimited</small>` : html`<select data-field="plan_id" aria-label="Plan">${planOptions(u.plan_id)}</select>
        ${u.requested_plan ? html`<div class="request"><span class="chip blue">Wants ${plans.find((p) => p.id === u.requested_plan)?.name}</span>
          <button class="btn small primary" data-act="approve">Approve</button><button class="btn small" data-act="decline">Decline</button></div>` : ''}`}</td>
      <td>${u.used}<br><small>this month</small></td>
      <td><span class="chip ${u.status === 'active' ? 'green' : 'red'}">${u.status === 'active' ? 'Active' : 'Suspended'}</span><br><small>Seen ${date(u.last_login_at)}</small></td>
      <td>${locked ? '' : html`<div class="row" style="gap:6px">
        <button class="btn small ${u.status === 'active' ? 'danger' : ''}" data-act="status">${u.status === 'active' ? 'Suspend' : 'Restore'}</button>
        <button class="btn small" data-act="password">Reset password</button></div>`}</td>
    </tr>`;
  };

  const load = async () => {
    list = (await api(`/admin/users?q=${encodeURIComponent(search)}`)).users;
    if (!ctx.alive()) return;
    mount($('#table', page), html`<div class="table-wrap"><table>
      <thead><tr><th>Person</th><th>Role</th><th>Plan</th><th>Runs</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${list.map(row)}</tbody></table></div>`);
  };

  const update = async (id, body, message) => {
    try {
      await api(`/admin/users/${id}`, { method: 'PATCH', body });
      toast(message);
    } catch (error) {
      toast(error.message, 'bad');
    }
    await guard(async () => {
      await load();
      await ctx.refreshMe();
    });
  };

  const addPerson = () =>
    modal(
      html`<h2>Add a person</h2>
        <form class="stack">
          <label class="field">Name<input name="name" required maxlength="80"></label>
          <label class="field">Email<input name="email" type="email" required autocomplete="off"></label>
          <label class="field">Temporary password (10+ characters)<input name="password" type="password" required minlength="10" autocomplete="new-password"></label>
          ${owner ? html`<label class="field">Role<select name="role"><option value="user">User</option><option value="admin">Sub admin</option></select></label>` : ''}
          <label class="field" data-user>Plan<select name="plan_id">${planOptions('free')}</select></label>
          <div class="stack" data-admin hidden>
            <label class="check"><input type="checkbox" name="can_manage_users"> Can manage users and their plans</label>
            <label class="check"><input type="checkbox" name="can_manage_library"> Can edit and delete every hook</label>
          </div>
          <div class="row end"><button class="btn primary" type="submit">Create account</button></div>
        </form>`,
      (dialog, close) => {
        const form = $('form', dialog);
        form.elements.role?.addEventListener('change', (e) => {
          const admin = e.target.value === 'admin';
          $$('[data-admin]', dialog).forEach((el) => (el.hidden = !admin));
          $$('[data-user]', dialog).forEach((el) => (el.hidden = admin));
        });
        onSubmit(form, async (values) => {
          await api('/admin/users', { method: 'POST', body: values });
          close();
          toast('Account created');
          await load();
        });
      }
    );

  const resetPassword = (u) =>
    modal(
      html`<h2>New password for ${u.name}</h2>
        <form class="stack">
          <label class="field">Temporary password (10+ characters)<input name="password" type="password" required minlength="10" autocomplete="new-password"></label>
          <p class="muted">They will be signed out everywhere.</p>
          <div class="row end"><button class="btn primary" type="submit">Set password</button></div>
        </form>`,
      (dialog, close) =>
        onSubmit($('form', dialog), async ({ password }) => {
          await api(`/admin/users/${u.id}`, { method: 'PATCH', body: { password } });
          close();
          toast('Password updated');
        })
    );

  page.addEventListener('input', (e) => {
    if (e.target.type !== 'search') return;
    clearTimeout(typing);
    typing = setTimeout(() => {
      search = e.target.value.trim();
      guard(load);
    }, 300);
  });
  page.addEventListener('change', (e) => {
    const { field } = e.target.dataset;
    if (!field) return;
    const id = e.target.closest('tr').dataset.id;
    update(id, { [field]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }, 'Saved');
  });
  page.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if ('new' in button.dataset) return addPerson();
    const u = list.find((x) => String(x.id) === button.closest('tr')?.dataset.id);
    if (!u) return;
    if (button.dataset.act === 'password') return resetPassword(u);
    if (button.dataset.act === 'approve') return update(u.id, { plan_id: u.requested_plan }, 'Plan updated');
    if (button.dataset.act === 'decline') return update(u.id, { clear_request: true }, 'Request declined');
    if (button.dataset.act === 'status') {
      if (u.status !== 'active') return update(u.id, { status: 'active' }, 'Access restored');
      if (await confirmDialog(`Suspend ${u.name}?`, 'They will be signed out and unable to sign in until restored.', 'Suspend')) {
        update(u.id, { status: 'suspended' }, 'Suspended');
      }
    }
  });

  await load();
  return () => clearTimeout(typing);
}

/* ---------- Plans ---------- */

export async function plans(page, ctx) {
  const data = await api('/plans');
  if (!ctx.alive()) return;
  const input = (label, name, value, type = 'text') =>
    html`<label class="field">${label}<input name="${name}" type="${type}" value="${value}" ${name === 'tagline' ? '' : 'required'}></label>`;
  mount(page, html`
    <div class="page-head"><div><h1>Plans</h1><p>These appear on the website and set what each user can do. Write a price like “₹999 / month”.</p></div></div>
    <div class="grid-2">${data.plans.map((p) => html`<form class="card stack" data-id="${p.id}">
      <h4>${p.id}</h4>
      ${input('Name', 'name', p.name)}
      <div class="cols">
        ${input('Price in India (₹)', 'price_label', p.price_label)}
        ${input('Price elsewhere ($)', 'price_usd_label', p.price_usd_label)}
      </div>
      ${input('Tagline', 'tagline', p.tagline)}
      ${input('Runs per month', 'monthly_limit', p.monthly_limit, 'number')}
      ${input('Maximum input characters', 'max_input_chars', p.max_input_chars, 'number')}
      <label class="check"><input type="checkbox" name="deep_research" ${p.deep_research ? 'checked' : ''}> Deep research with search signals</label>
      <label class="check"><input type="checkbox" name="library_access" ${p.library_access ? 'checked' : ''}> Can browse templates</label>
      <button class="btn primary" type="submit">Save plan</button>
    </form>`)}</div>`);
  $$('form', page).forEach((form) =>
    onSubmit(form, async (values) => {
      await api(`/admin/plans/${form.dataset.id}`, { method: 'PATCH', body: values });
      toast('Plan saved');
    })
  );
}
