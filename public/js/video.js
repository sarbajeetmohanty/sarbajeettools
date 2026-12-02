// Shows the video a hook or format was taken from.
import { html, modal } from './ui.js';
import { icon } from './icons.js';

/** Works out the platform and, where possible, an address that can be played inside the page. */
export function videoInfo(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^(www|m)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  const safe = (id) => (/^[\w-]{5,40}$/.test(id || '') ? id : null);

  if (host === 'youtu.be' || host === 'youtube.com') {
    const id = safe(host === 'youtu.be' ? parts[0] : parts[0] === 'shorts' || parts[0] === 'embed' ? parts[1] : url.searchParams.get('v'));
    return { url: url.href, platform: 'YouTube', embed: id && `https://www.youtube-nocookie.com/embed/${id}`, tall: parts[0] === 'shorts' };
  }
  if (host === 'instagram.com') {
    const at = parts.findIndex((p) => ['reel', 'reels', 'p', 'tv'].includes(p));
    const id = safe(at >= 0 ? parts[at + 1] : null);
    return { url: url.href, platform: 'Instagram', embed: id && `https://www.instagram.com/reel/${id}/embed`, tall: true };
  }
  return { url: url.href, platform: host, embed: null };
}

/** A button when the video can play here, otherwise a link to it. */
export function watchButton(link, label = 'Watch reference') {
  const v = videoInfo(link);
  if (!v) return '';
  const face = html`<span class="play" aria-hidden="true"></span><span><b>${label}</b><small>${v.platform}</small></span>`;
  return v.embed
    ? html`<button type="button" class="reference" data-watch="${v.url}">${face}</button>`
    : html`<a class="reference" href="${v.url}" target="_blank" rel="noopener noreferrer">${face}</a>`;
}

/** The player loads only when asked for, so nothing is fetched from other sites before that. */
export function watch(link) {
  const v = videoInfo(link);
  if (!v?.embed) return;
  modal(html`<h2>Reference video</h2>
    <div class="player ${v.tall ? 'tall' : ''}"><iframe src="${v.embed}" title="Reference video on ${v.platform}"
      allow="encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>
    <a class="btn" href="${v.url}" target="_blank" rel="noopener noreferrer">${icon('arrow')}Open on ${v.platform}</a>`);
}

// One listener for every watch button, wherever it is drawn.
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-watch]');
  if (button) watch(button.dataset.watch);
});
