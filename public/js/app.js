import { $, api, html, mount, onSubmit, toast, guard } from './ui.js';
import { icon } from './icons.js';
import { studio, runView, historyView } from './views/studio.js';
import { library, addHooks } from './views/library.js';
import { overview, users, plans } from './views/admin.js';
import { account } from './views/account.js';
import { performance, reviewView } from './views/performance.js';
import { formats } from './views/formats.js';
import { results } from './views/results.js';
import { observations } from './views/observations.js';
import { transcribe } from './views/transcribe.js';

const root = $('#root');
const state = { appName: '', needsSetup: false, user: null };
let cleanup = null;
let renderId = 0;

const brand = () => html`<a href="/" class="brand"><img src="/favicon.svg?v=2" alt="" width="30" height="30">${state.appName}</a>`;
const setTitle = (name) => (document.title = `${name} · ${state.appName}`);

async function refresh() {
  Object.assign(state, await api('/session'));
}

/* ---------- Sign in, sign up, first-run setup ---------- */

const field = (label, name, type, autocomplete = 'off', extra = '') =>
  html`<label class="field">${label}<input name="${name}" type="${type}" required autocomplete="${autocomplete}"
    ${extra === 'min' ? html`minlength="10"` : ''}></label>`;

const passwordField = (label, autocomplete) => html`<label class="field">${label}
  <span class="password"><input name="password" type="password" required autocomplete="${autocomplete}" ${autocomplete === 'new-password' ? html`minlength="10"` : ''}>
  <button type="button" data-reveal aria-label="Show password" aria-pressed="false">${icon('eye')}</button></span></label>`;

function authScreen(mode) {
  const name = () => field('Full name', 'name', 'text', 'name');
  const email = () => field('Email', 'email', 'email', 'email');
  const screens = {
    setup: {
      page: 'Set up',
      title: 'Create the main admin',
      sub: 'A one-time step. The setup code is shown in the server terminal and saved in data/setup-code.txt.',
      fields: () => [field('Setup code', 'code', 'text'), name(), email(), passwordField('Password (10+ characters)', 'new-password')],
      action: 'Create main admin', endpoint: '/setup',
    },
    signup: {
      page: 'Create account',
      title: 'Create your account',
      sub: 'Free to start.',
      fields: () => [name(), email(), passwordField('Password (10+ characters)', 'new-password')],
      action: 'Create account', endpoint: '/signup',
      legal: true,
      foot: html`Already have an account? <a href="#/login">Sign in</a>`,
    },
    login: {
      page: 'Sign in',
      title: 'Welcome back',
      sub: '',
      fields: () => [email(), passwordField('Password', 'current-password')],
      action: 'Sign in', endpoint: '/login',
      foot: html`New here? <a href="#/signup">Create an account</a>`,
      help: 'Forgot your password? Ask your admin to reset it.',
    },
  };
  const s = screens[mode];
  setTitle(s.page);
  mount(root, html`<div class="auth">
    <main class="auth-main">
      ${brand()}
      <form class="auth-form">
        <div><h1>${s.title}</h1>${s.sub ? html`<p>${s.sub}</p>` : ''}</div>
        ${s.fields()}
        <button class="btn accent large block" type="submit">${s.action}</button>
        ${s.legal ? html`<p class="auth-legal">By creating an account you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy policy</a>.</p>` : ''}
        ${s.help ? html`<p class="auth-legal">${s.help}</p>` : ''}
        ${s.foot ? html`<p class="foot-link">${s.foot}</p>` : ''}
      </form>
    </main>
    <aside class="auth-side">
      <h2>Hooks, scripts and what works.</h2>
      <div class="auth-sample">
        <span class="chip accent">Example · Score 96</span>
        <p>If you check your phone the second you wake up, your day is already ruined. Do this instead.</p>
        <span class="chip">Pattern interrupt</span> <span class="chip green">Mass reach</span>
      </div>
    </aside>
  </div>`);
  const form = $('form', root);
  $('[data-reveal]', form).addEventListener('click', (e) => {
    const button = e.currentTarget;
    const input = form.elements.password;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(show));
    button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  if (matchMedia('(min-width: 961px)').matches) form.querySelector('input').focus();
  onSubmit(form, async (values) => {
    await api(s.endpoint, { method: 'POST', body: values });
    await refresh();
    history.replaceState(null, '', '#/studio');
    render();
  });
}

/* ---------- Shell and routing ---------- */

const routes = {
  studio: { view: studio, title: 'Studio' },
  run: { view: runView, nav: 'history', title: 'Result' },
  history: { view: historyView, title: 'History' },
  performance: { view: performance, title: 'What works' },
  results: { view: results, title: 'Results' },
  observations: { view: observations, title: 'Observations' },
  transcribe: { view: transcribe, title: 'Reel transcripts' },
  review: { view: reviewView, nav: 'performance', title: 'Review' },
  formats: { view: formats, title: 'Formats', allow: (p) => p.admin },
  library: { view: library, title: 'Library', allow: (p) => p.browseLibrary },
  add: { view: addHooks, title: 'Add hooks', allow: (p) => p.admin },
  overview: { view: overview, title: 'Overview', allow: (p) => p.admin },
  users: { view: users, title: 'Users', allow: (p) => p.manageUsers },
  plans: { view: plans, title: 'Plans', allow: (p) => p.managePlans },
  account: { view: account, title: 'Account' },
};

function menu(active) {
  const p = state.user.permissions;
  const link = (id, glyph, label, badge) => html`<a href="#/${id}" ${active === id ? html`aria-current="page"` : ''}>
    ${icon(glyph)}${label}${badge ? html`<span class="badge" title="Plan requests">${badge}</span>` : ''}</a>`;
  return html`
    <h4>Create</h4>
    ${link('studio', 'studio', 'Studio')}
    ${link('transcribe', 'wave', 'Reel transcripts')}
    ${link('history', 'history', 'History')}
    ${link('performance', 'trend', 'What works')}
    ${link('results', 'chart', 'Results')}
    ${link('observations', 'spark', 'Observations')}
    ${p.browseLibrary ? link('library', 'library', p.admin ? 'Hook library' : 'Templates') : ''}
    ${p.admin ? html`<h4>Admin</h4>
      ${link('add', 'add', 'Add hooks')}
      ${link('formats', 'layers', 'Formats')}
      ${link('overview', 'chart', 'Overview')}
      ${p.manageUsers ? link('users', 'users', p.manageTeam ? 'Team & users' : 'Users', state.user.planRequests) : ''}
      ${p.managePlans ? link('plans', 'tag', 'Plans') : ''}` : ''}
    <h4>You</h4>
    ${link('account', 'user', 'Account')}`;
}

function meCard() {
  const u = state.user;
  const limit = u.plan.monthly_limit;
  const role = { owner: 'Main admin', admin: 'Sub admin', user: `${u.plan.name} plan` }[u.role];
  const share = limit === null ? 0 : Math.min(100, (u.used / Math.max(limit, 1)) * 100);
  return html`
    ${limit === null ? '' : html`<div class="usage"><b>${u.used} of ${limit} runs used</b>
      <div class="meter ${share >= 100 ? 'full' : ''}"><i style="width:${share}%"></i></div>
      <span>Resets ${new Date(u.resetsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
      <a class="btn small" href="#/account">See plans</a></div>`}
    <div class="who">
      <span class="avatar" aria-hidden="true">${[...u.name][0]?.toUpperCase()}</span>
      <span><b>${u.name}</b><small>${role}</small></span>
      <button class="icon-btn" data-signout title="Sign out" aria-label="Sign out">${icon('out')}</button>
    </div>`;
}

function shell() {
  if ($('.shell', root)) return;
  mount(root, html`<a class="skip" href="#page" data-skip>Skip to content</a><div class="shell">
    <aside class="side">
      <div class="side-top">${brand()}<button class="icon-btn menu-toggle" aria-label="Menu" aria-expanded="false">${icon('menu')}</button></div>
      <nav class="menu" aria-label="Studio"></nav>
      <div class="me"></div>
    </aside>
    <main class="page" id="page" tabindex="-1"></main>
  </div>`);
  const side = $('.side', root);
  const toggle = $('.menu-toggle', side);
  const setOpen = (open) => {
    side.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  // The skip link must not change the route held in the address.
  $('[data-skip]', root).addEventListener('click', (e) => {
    e.preventDefault();
    $('.page', root).focus();
  });
  side.addEventListener('click', (e) => {
    if (e.target.closest('.menu-toggle')) setOpen(!side.classList.contains('open'));
    else if (e.target.closest('a')) setOpen(false);
    if (e.target.closest('[data-signout]')) {
      guard(async () => {
        await api('/logout', { method: 'POST' });
        state.user = null;
        history.replaceState(null, '', '#/login');
        render();
      });
    }
  });
}

async function render() {
  const id = ++renderId;
  cleanup?.();
  cleanup = null;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const [name = 'studio', param] = location.hash.replace(/^#\//, '').split('/');

  if (state.needsSetup) return authScreen('setup');
  if (!state.user) return authScreen(name === 'signup' ? 'signup' : 'login');

  let key = Object.hasOwn(routes, name) ? name : 'studio';
  if (routes[key].allow && !routes[key].allow(state.user.permissions)) key = 'studio';
  setTitle(routes[key].title);
  shell();
  const draw = () => {
    mount($('.menu', root), menu(routes[key].nav || key));
    mount($('.me', root), meCard());
  };
  draw();

  // A fresh element per page, so listeners from the previous page are gone.
  const old = $('.page', root);
  const page = old.cloneNode(false);
  old.replaceWith(page);
  window.scrollTo(0, 0);

  const ctx = {
    state,
    param,
    alive: () => id === renderId,
    reload: render,
    refreshMe: async () => {
      await refresh();
      if (state.user && id === renderId) draw();
    },
    signedOut: async () => {
      await refresh();
      history.replaceState(null, '', '#/signup');
      render();
    },
  };
  try {
    const result = await routes[key].view(page, ctx);
    if (id === renderId) cleanup = result || null;
    else result?.();
  } catch (error) {
    if (id !== renderId) return;
    toast(error.message, 'bad');
    mount(page, html`<div class="card empty"><h3>We could not open this</h3><p>${error.message}</p><a class="btn" href="#/studio">Back to studio</a></div>`);
  }
}

addEventListener('hashchange', render);
addEventListener('signed-out', () => {
  if (!state.user) return;
  state.user = null;
  history.replaceState(null, '', '#/login');
  render();
});

refresh()
  .then(render)
  .catch((error) =>
    mount(root, html`<div class="boot"><div class="card empty"><h3>The studio could not load</h3><p>${error.message}</p><a class="btn" href="/app">Try again</a></div></div>`)
  );
