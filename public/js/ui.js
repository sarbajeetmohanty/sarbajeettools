// Small shared helpers. The html`` tag escapes every value by default.
class Safe {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const renderValue = (v) => {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(renderValue).join('');
  if (v instanceof Safe) return v.value;
  return escapeHtml(String(v));
};

export const html = (strings, ...values) =>
  new Safe(strings.reduce((out, s, i) => out + s + (i < values.length ? renderValue(values[i]) : ''), ''));

/** Marks a trusted, hard-coded string as markup. Never pass user or server text. */
export const raw = (markup) => new Safe(markup);

export const mount = (el, content) => {
  el.innerHTML = renderValue(content);
  return el;
};

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-requested-with': 'app' },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || 'Something went wrong.');
    error.status = res.status;
    if (res.status === 401 && path !== '/login') window.dispatchEvent(new Event('signed-out'));
    throw error;
  }
  return data;
}

export function toast(message, type = 'ok') {
  // An open dialog sits above the page, so the message has to live inside it to be seen.
  const host = $$('dialog[open]').pop() || document.body;
  let tray = $(':scope > .toasts', host);
  if (!tray) {
    tray = Object.assign(document.createElement('div'), { className: 'toasts' });
    tray.setAttribute('role', 'status');
    host.append(tray);
  }
  const item = Object.assign(document.createElement('div'), { className: `toast ${type}`, textContent: message });
  tray.append(item);
  setTimeout(() => item.classList.add('out'), 3600);
  setTimeout(() => item.remove(), 4100);
}

export async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Copied');
  } catch {
    toast('Could not copy. Select the text and copy it manually.', 'bad');
  }
}

/** Opens a dialog. `setup(dialog, close)` wires its content; resolves with the value passed to close. */
export function modal(content, setup, { wide = false } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    if (wide) dialog.className = 'wide';
    mount(dialog, html`<button type="button" class="x" data-close aria-label="Close">×</button><div class="dialog-body" tabindex="-1">${content}</div>`);
    document.body.append(dialog);
    let result = null;
    const close = (value = null) => {
      result = value;
      dialog.close();
    };
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || e.target.closest('[data-close]')) close();
    });
    dialog.showModal();
    // Start on the first field of a short form, otherwise on the content rather than the close button.
    (($('input, textarea, select', dialog) && !wide ? $('input, textarea, select', dialog) : $('.dialog-body', dialog))).focus();
    setup?.(dialog, close);
  });
}

export const confirmDialog = (title, message, action = 'Confirm') =>
  modal(
    html`<h2>${title}</h2><p class="muted">${message}</p>
      <div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${action}</button></div>`,
    (dialog, close) => $('[data-ok]', dialog).addEventListener('click', () => close(true))
  );

/** Wires a form so it shows a busy state and reports errors. */
export function onSubmit(form, handler) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('[type="submit"]', form);
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      await handler(Object.fromEntries(new FormData(form)));
    } catch (error) {
      toast(error.message, 'bad');
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  });
}

export const guard = async (task) => {
  try {
    return await task();
  } catch (error) {
    toast(error.message, 'bad');
    return undefined;
  }
};

export const date = (ms) =>
  ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never';
