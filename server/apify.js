// Fetches the video behind an Instagram reel link through Apify, so it can be watched and analysed.
// Tokens come from APIFY_TOKENS in the .env file. They are never logged or sent to the browser.
import { config } from './env.js';

const MAX_BYTES = 14 * 1024 * 1024;
const tokens = config.apifyTokens.map((value) => ({ value, dead: false, cool: 0 }));
let turn = 0;

export const apifyReady = () => tokens.some((t) => !t.dead);

/** 'instagram' or '' for any other link. */
export function reelPlatform(link) {
  try {
    const host = new URL(link).hostname.replace(/^www\.|^m\./, '');
    if (host === 'instagram.com' || host === 'instagr.am') return 'instagram';
  } catch {
    /* not a link */
  }
  return '';
}

async function runActor(actor, input) {
  let lastStatus = 0;
  for (let tries = 0; tries < Math.min(tokens.length, 6); tries += 1) {
    const live = tokens.filter((t) => !t.dead && t.cool < Date.now());
    if (!live.length) break;
    const token = live[turn++ % live.length];
    let res;
    try {
      res = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?timeout=110`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token.value}`, 'content-type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(130_000),
      });
    } catch {
      continue;
    }
    lastStatus = res.status;
    // A token that is invalid or out of credit is set aside; a busy one rests for a minute.
    if ([401, 402, 403].includes(res.status)) {
      token.dead = true;
      continue;
    }
    if (res.status === 429) {
      token.cool = Date.now() + 60_000;
      continue;
    }
    if (!res.ok) throw new Error(`The reel service answered ${res.status}.`);
    return res.json();
  }
  throw new Error(lastStatus ? 'The reel service is not available right now.' : 'No reel service token is available.');
}

/** Only public https addresses are fetched. */
function safeUrl(value) {
  const url = new URL(String(value));
  if (url.protocol !== 'https:' || /^(localhost|\[|\d+\.\d+\.\d+\.\d+$)/i.test(url.hostname) || !url.hostname.includes('.')) {
    throw new Error('The reel service returned an address that cannot be used.');
  }
  return url.href;
}

async function download(address) {
  const res = await fetch(safeUrl(address), { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error('The reel video could not be downloaded.');
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('The reel is too long to analyse. Upload a trimmed clip instead.');
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('The reel is too long to analyse. Upload a trimmed clip instead.');
    chunks.push(chunk);
  }
  const type = (res.headers.get('content-type') || '').split(';')[0];
  return { mimeType: /^video\/(mp4|webm|quicktime)$/.test(type) ? type : 'video/mp4', data: Buffer.concat(chunks).toString('base64') };
}

/** Returns { mimeType, data } for the reel behind a link. */
export async function reelClip(link) {
  const platform = reelPlatform(link);
  if (!platform) throw new Error('Only YouTube and Instagram links can be watched.');
  if (!apifyReady()) throw new Error('Instagram reels need a reel service token. Upload a clip instead.');
  const items = await runActor('apify~instagram-scraper', { directUrls: [link], resultsType: 'posts', resultsLimit: 1, addParentData: false });
  const item = Array.isArray(items) ? items[0] : null;
  const address = item?.videoUrl;
  if (!address) throw new Error('That link has no video the reel service could reach. It may be private, removed, or a photo post.');
  return download(address);
}

/* ---------- Transcribing: audio of many reels at once ---------- */

const AUDIO_MAX = 24 * 1024 * 1024; // Groq Whisper accepts files up to 25 MB

const shortCode = (link) => String(link).match(/\/(?:reel|reels|p|tv)\/([\w-]+)/i)?.[1] || '';

/** The address of the smallest media file an item offers: audio first, then video. */
function mediaAddress(item) {
  if (!item) return '';
  if (item.audioUrl) return item.audioUrl;
  if (item.videoUrl) return item.videoUrl;
  const child = (item.childPosts || []).find((c) => c.audioUrl || c.videoUrl);
  return child?.audioUrl || child?.videoUrl || '';
}

/**
 * One Apify run for a group of links, so the slow start-up is paid once.
 * Returns a Map of link -> media address. A link that is missing could not be matched.
 */
export async function reelAddresses(links) {
  if (!apifyReady()) throw new Error('No reel service token is available.');
  const items = await runActor('apify~instagram-scraper', { directUrls: links, resultsType: 'details', resultsLimit: links.length, addParentData: false });
  const list = Array.isArray(items) ? items : [];
  const found = new Map();
  for (const link of links) {
    const code = shortCode(link);
    const item = list.find((i) => i?.shortCode && i.shortCode === code) || (links.length === 1 ? list[0] : null);
    const address = mediaAddress(item);
    if (address) found.set(link, address);
  }
  return found;
}

/** Downloads the media file as a buffer. */
export async function reelBuffer(address, max = AUDIO_MAX) {
  const res = await fetch(safeUrl(address), { signal: AbortSignal.timeout(40_000) });
  if (!res.ok) throw new Error(`Instagram refused the download (HTTP ${res.status}). The link may have expired. Retry to fetch a fresh one.`);
  if (Number(res.headers.get('content-length')) > max) throw new Error('This reel is too large to transcribe (25 MB limit).');
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > max) throw new Error('This reel is too large to transcribe (25 MB limit).');
    chunks.push(chunk);
  }
  if (!size) throw new Error('Instagram returned an empty file. Retry.');
  const type = (res.headers.get('content-type') || '').split(';')[0];
  return { buffer: Buffer.concat(chunks), type: /^(video|audio)\//.test(type) ? type : 'video/mp4' };
}
