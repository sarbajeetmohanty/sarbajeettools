// Reference video links and view counts saved with hooks and formats.
import { fail } from './http.js';

/** Returns a safe https address, or '' when nothing was given. */
export function videoLink(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return fail(400, `This is not a valid link: ${raw.slice(0, 60)}`);
  }
  url.protocol = 'https:';
  if (!url.hostname.includes('.') || url.username || url.password || url.href.length > 500) {
    return fail(400, `This is not a valid video link: ${raw.slice(0, 60)}`);
  }
  return url.href;
}

/** A public YouTube video or Short as a plain watch address, or '' for any other link. */
export function youtubeUrl(link) {
  try {
    const url = new URL(link);
    const host = url.hostname.replace(/^www\.|^m\./, '');
    let id = '';
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com') id = url.pathname.startsWith('/shorts/') ? url.pathname.split('/')[2] : url.searchParams.get('v') || '';
    return /^[\w-]{6,20}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : '';
  } catch {
    return '';
  }
}

const LINK = /(?:https?:\/\/|www\.)\S+|\b(?:instagram\.com|youtube\.com|youtu\.be)\/\S+/i;

const MULTIPLIER = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, billion: 1e9, lakh: 1e5, lakhs: 1e5, lac: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };

/** Reads "1.2M", "850k", "2 lakh", "1,200,000 views" or a plain number. Returns 0 when it is not a view count. */
export function parseViews(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), 1e10) : 0;
  const match = String(value ?? '')
    .trim()
    .toLowerCase()
    .match(/^(?:views?\s*[:=-]?\s*)?([\d][\d,]*(?:\.\d+)?)\s*(k|thousand|mn|m|million|b|billion|lakhs?|lac|cr|crores?)?\s*(?:views?|plays?)?$/);
  if (!match) return 0;
  const n = Number(match[1].replace(/,/g, '')) * (MULTIPLIER[match[2]] || 1);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 1e10) : 0;
}

/**
 * Reads pasted lines. A link may sit on the same line as its hook, or alone on the line below it.
 * After a "|" a line may also carry a link and a view count, in any order.
 * List numbering, bullets and wrapping quotes are removed from the hook.
 */
export function parseHookLines(raw) {
  const hooks = [];
  for (let source of String(raw || '').split(/\r?\n/)) {
    let views = 0;
    const alone = !source.includes('|') && !LINK.test(source) ? parseViews(source) : 0;
    if (alone && hooks.length) {
      if (!hooks.at(-1).views) hooks.at(-1).views = alone;
      continue;
    }
    if (source.includes('|')) {
      const [first, ...rest] = source.split('|');
      const kept = [];
      for (const part of rest) {
        const v = !LINK.test(part) ? parseViews(part) : 0;
        if (v) views = v;
        else kept.push(part);
      }
      source = [first, ...kept].join('|');
    }
    const found = source.match(LINK)?.[0] || '';
    const link = found.replace(/[)\]>,.;"”]+$/, '');
    const text = (found ? source.replace(found, ' ') : source)
      .trim()
      .replace(/^(?:\d{1,4}[.)]\s+|[-*•]\s+)/, '')
      .replace(/[\s|–—:(\[<-]+$/, '')
      .replace(/^["“](.*)["”]$/, '$1')
      .trim();
    if (text) hooks.push({ text, link, views });
    else if (hooks.length) {
      if (link && !hooks.at(-1).link) hooks.at(-1).link = link;
      if (views && !hooks.at(-1).views) hooks.at(-1).views = views;
    }
  }
  return hooks;
}
