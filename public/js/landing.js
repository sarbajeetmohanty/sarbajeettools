import { $, $$, api, html, mount } from './ui.js';

/* ---------- Navigation ---------- */
const nav = $('#nav');
if (nav) {
  const burger = $('.burger', nav);
  const setMenu = (open) => {
    nav.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  burger.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  $('#menu').addEventListener('click', (e) => e.target.closest('a') && setMenu(false));
  addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false));
  addEventListener('click', (e) => !nav.contains(e.target) && setMenu(false));

  // The link for the page you are on.
  const here = location.pathname.replace(/\/+$/, '') || '/';
  $$('#menu a', nav).forEach((a) => {
    if (a.getAttribute('href') === here) a.setAttribute('aria-current', 'page');
  });
}

/* ---------- Content slides in as you scroll (only what starts below the fold) ---------- */
if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
  const seen = new IntersectionObserver(
    (entries) =>
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        seen.unobserve(entry.target);
      }),
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
  );
  $$('.reveal').forEach((el) => {
    if (el.getBoundingClientRect().top < innerHeight) return;
    el.classList.add('pending');
    seen.observe(el);
  });
}

/* ---------- Reel screenshots open larger ---------- */
const lightbox = $('#lightbox');
const reels = $('#reels');
if (lightbox && reels) {
  reels.addEventListener('click', (e) => {
    const image = e.target.closest('button')?.querySelector('img');
    if (!image) return;
    const full = $('img', lightbox);
    full.src = image.src;
    full.alt = image.alt;
    lightbox.showModal();
  });
  lightbox.addEventListener('click', (e) => (e.target === lightbox || e.target.closest('button')) && lightbox.close());
}

/* ---------- Pricing ---------- */
const plansBox = $('#plans');
if (plansBox) {
  const inIndia = () => /^Asia\/(Kolkata|Calcutta)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  const remember = (value) => {
    try {
      if (value) localStorage.setItem('currency', value);
      return localStorage.getItem('currency');
    } catch {
      return null;
    }
  };
  let currency = remember() || (inIndia() ? 'INR' : 'USD');
  let planList = [];

  /** "₹999 / month" becomes an amount and a period. */
  const splitPrice = (label) => {
    const [amount, ...rest] = String(label).split('/');
    return { amount: amount.trim(), period: rest.join('/').trim() };
  };

  const tick = html`<span aria-label="Included">✓</span>`;
  const dash = html`<span class="off" aria-label="Not included">–</span>`;

  function drawPlans() {
    $$('[data-currency]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.currency === currency)));
    if (!planList.length) return;
    const featured = planList.length > 1 ? 1 : 0;
    const feature = (on, label) => html`<li class="${on ? '' : 'off'}">${label}${on ? '' : html`<span class="sr-only"> (not included)</span>`}</li>`;
    mount(
      plansBox,
      planList.map((p, i) => {
        const price = splitPrice(currency === 'INR' ? p.price_label : p.price_usd_label || p.price_label);
        return html`<article class="plan ${i === featured ? 'featured' : ''}">
          <div class="plan-top"><h3>${p.name}</h3>${i === featured ? html`<span class="chip accent">Recommended</span>` : ''}</div>
          <div class="price"><b>${price.amount}</b>${price.period ? html`<span>per ${price.period}</span>` : ''}</div>
          <p class="plan-line">${p.tagline}</p>
          <ul>
            ${feature(true, `${p.monthly_limit.toLocaleString()} runs every month`)}
            ${feature(true, '15 hooks and scripts in your format')}
            ${feature(true, 'Retention and skip rate reviews')}
            ${feature(p.deep_research, 'Deep research')}
            ${feature(p.library_access, 'Template library')}
          </ul>
          <a class="btn block ${i === featured ? 'accent' : ''}" href="/app#/signup">${i === 0 ? 'Start free' : `Choose ${p.name}`}</a>
        </article>`;
      })
    );

    const table = $('#compare');
    if (table) {
      const row = (label, cell) => html`<tr><th scope="row">${label}</th>${planList.map((p) => html`<td>${cell(p)}</td>`)}</tr>`;
      mount(
        table,
        html`<thead><tr><td></td>${planList.map((p) => html`<th scope="col">${p.name}</th>`)}</tr></thead>
        <tbody>
          ${row('Runs every month', (p) => p.monthly_limit.toLocaleString())}
          ${row('Script or input length', (p) => `${p.max_input_chars.toLocaleString()} characters`)}
          ${row('15 hooks every run', () => tick)}
          ${row('Reference reel on bank hooks', () => tick)}
          ${row('Scripts in your format', () => tick)}
          ${row('Retention graph and skip rate review', () => tick)}
          ${row('Results tracking and creator profile', () => tick)}
          ${row('Deep research', (p) => (p.deep_research ? tick : dash))}
          ${row('Template library', (p) => (p.library_access ? tick : dash))}
        </tbody>`
      );
    }
  }

  $$('[data-currency]').forEach((button) =>
    button.addEventListener('click', () => {
      currency = button.dataset.currency;
      remember(currency);
      drawPlans();
    })
  );
  drawPlans();
  api('/plans')
    .then(({ plans }) => {
      planList = plans;
      drawPlans();
    })
    .catch(() => mount(plansBox, html`<p class="muted">Plans could not be loaded. Please refresh the page.</p>`));
}

// "Show more results": each press reveals the next batch until every screen is showing.
const moreBtn = $('#more-results');
if (moreBtn && reels) {
  const count = $('#more-count');
  const step = Number(moreBtn.dataset.step) || 12;
  const update = () => {
    const left = reels.querySelectorAll('button[hidden]').length;
    const total = reels.querySelectorAll('button').length;
    if (count) count.textContent = left ? `Showing ${total - left} of ${total}` : `All ${total} shown`;
    if (!left) moreBtn.hidden = true;
  };
  moreBtn.addEventListener('click', () => {
    [...reels.querySelectorAll('button[hidden]')].slice(0, step).forEach((b) => (b.hidden = false));
    update();
  });
  update();
}

// Reviews written by real users in the app. The section stays hidden until there is at least one.
const reviewBox = $('#reviews');
if (reviewBox) {
  fetch('/api/site-reviews').then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.count) return;
    const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
    $('#reviews-summary').textContent = `${d.average} out of 5 from ${d.count} ${d.count === 1 ? 'person' : 'people'}`;
    const list = $('#reviews-list');
    d.reviews.forEach((r) => {
      const card = document.createElement('article');
      const head = document.createElement('header');
      const who = document.createElement('b'); who.textContent = r.name;
      const star = document.createElement('em'); star.textContent = stars(r.rating);
      const msg = document.createElement('p'); msg.textContent = r.message;
      head.append(who, star); card.append(head, msg); list.append(card);
    });
    if (!d.reviews.length) list.hidden = true;
    reviewBox.hidden = false;
  }).catch(() => {});
}
