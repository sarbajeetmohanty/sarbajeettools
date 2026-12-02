// Reel transcripts: paste Instagram reel links, get the script with timestamps.
// Links are scraped in groups (one Apify run per group), then transcribed in parallel.
// Groq Whisper gives exact timestamps; without a Groq key Gemini transcribes with approximate ones.
import { db, one, run, now } from './db.js';
import { reelAddresses, reelBuffer } from './apify.js';
import { groqReady, transcribeAudio } from './groq.js';
import { hinglishLines } from './hinglish.js';
import { generateJson } from './gemini.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    short_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','scraping','transcribing','done','failed')),
    error TEXT,
    text TEXT NOT NULL DEFAULT '',
    segments TEXT NOT NULL DEFAULT '[]',
    engine TEXT NOT NULL DEFAULT '',
    hinglish_lines TEXT,
    hook TEXT NOT NULL DEFAULT '',
    cta TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (user_id, url)
  );
  CREATE INDEX IF NOT EXISTS transcripts_user ON transcripts(user_id, id);
`);

const GROUP = 6; // links per Apify run
const GROUPS_AT_ONCE = 3;
const TRANSCRIBE_AT_ONCE = 4;

export const reelLink = (value) => {
  try {
    const url = new URL(String(value).trim());
    const host = url.hostname.replace(/^www\.|^m\./, '');
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    if (host !== 'instagram.com') return '';
    const m = url.pathname.match(/^\/(?:[\w.]+\/)?(reel|reels|p|tv)\/([\w-]+)/i);
    return m ? `https://www.instagram.com/${m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase()}/${m[2]}/` : '';
  } catch {
    return '';
  }
};

const shortId = (link) => link.match(/\/(?:reel|p|tv)\/([\w-]+)/i)?.[1] || 'reel';

/** Plain "what happened, what to do" messages. */
function friendly(error) {
  const msg = String(error?.message || error || '');
  if (/No reel service token/i.test(msg)) return 'No Apify tokens are available. Add tokens to the .env file.';
  if (/not available right now|answered (402|429)/i.test(msg)) return 'The reel service is busy or out of credit. Retry in a minute.';
  if (/No Groq key/i.test(msg)) return 'No Groq key is set.';
  if (/Groq answered 429/i.test(msg)) return 'The transcription service is rate-limiting. Retry in a minute.';
  if (/took too long/i.test(msg)) return 'Transcription took too long. Retry.';
  return msg.slice(0, 220) || 'Something went wrong.';
}

const patch = (id, fields) => {
  const keys = Object.keys(fields);
  run(`UPDATE transcripts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => fields[k]), now(), id);
};

/** The opening and closing lines, taken word for word from the script. */
function hookAndCta(text) {
  const sentences = text.replace(/\s+/g, ' ').match(/[^.!?।]+[.!?।]*/g)?.map((s) => s.trim()).filter(Boolean) || [];
  if (!sentences.length) return { hook: '', cta: '' };
  // The closing line counts as a call to action only when it really asks viewers to do something.
  const ASKS = /\b(follow|subscribe|comment|share|save|like|dm|link in (?:bio|description)|tap|click|join|check out|watch|turn on|send)\b|फॉलो|सब्सक्राइब|कमेंट|शेयर|सेव|लाइक/i;
  const last = sentences.length > 2 ? sentences.at(-1) : '';
  return { hook: sentences.slice(0, 2).join(' ').slice(0, 200), cta: last && ASKS.test(last) ? last.slice(0, 200) : '' };
}

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: { segments: { type: 'ARRAY', items: { type: 'OBJECT', properties: { start: { type: 'NUMBER' }, end: { type: 'NUMBER' }, text: { type: 'STRING' } }, required: ['start', 'end', 'text'] } } },
  required: ['segments'],
};

async function geminiTranscribe(buffer, mimeType) {
  if (buffer.length > 14 * 1024 * 1024) throw new Error('This reel is too large to transcribe without a Groq key.');
  const { data } = await generateJson({
    system:
      'You transcribe speech from a short video exactly as spoken. Write Hindi in Devanagari and English in English. Never translate, summarise or add words. Split into short caption-sized segments in order, with start and end in seconds from the start of the video.',
    prompt: 'Transcribe all the speech in this video with timestamps.',
    schema: GEMINI_SCHEMA,
    images: [{ mimeType, data: buffer.toString('base64') }],
    temperature: 0,
    deadline: 120_000,
  });
  const segments = (data.segments || []).map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() })).filter((s) => s.text);
  const text = segments.map((s) => s.text).join(' ').trim();
  if (!text) throw new Error('No speech was found in this reel.');
  return { text, segments };
}

async function transcribeRow(row, address) {
  patch(row.id, { status: 'transcribing', error: null });
  let media;
  try {
    media = await reelBuffer(address);
  } catch (error) {
    // The link may have expired: fetch a fresh one once.
    if (!/HTTP (401|403|404|410)/.test(error.message)) throw error;
    const fresh = (await reelAddresses([row.url])).get(row.url);
    if (!fresh) throw error;
    media = await reelBuffer(fresh);
  }
  const engine = groqReady() ? 'groq' : 'gemini';
  const result = engine === 'groq' ? await transcribeAudio(media.buffer, `${row.short_id}.mp4`, media.type) : await geminiTranscribe(media.buffer, media.type);
  const { hook, cta } = hookAndCta(result.text);
  patch(row.id, { status: 'done', error: null, text: result.text, segments: JSON.stringify(result.segments), engine, hook, cta, hinglish_lines: null });
}

async function pool(items, size, task) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await task(items[next++]);
  }));
}

async function processGroup(rows) {
  const urls = rows.map((r) => r.url);
  let addresses = new Map();
  try {
    addresses = await reelAddresses(urls);
  } catch (error) {
    if (rows.length === 1) {
      patch(rows[0].id, { status: 'failed', error: friendly(error) });
      return;
    }
    // One bad group should not sink every link: try them one at a time.
    await pool(rows, TRANSCRIBE_AT_ONCE, async (row) => {
      try {
        const one1 = (await reelAddresses([row.url])).get(row.url);
        if (!one1) throw new Error('No video was found on this post. It may be a photo, private or removed.');
        await transcribeRow(row, one1);
      } catch (e) {
        patch(row.id, { status: 'failed', error: friendly(e) });
      }
    });
    return;
  }
  await pool(rows, TRANSCRIBE_AT_ONCE, async (row) => {
    try {
      let address = addresses.get(row.url);
      if (!address) address = (await reelAddresses([row.url]).catch(() => new Map())).get(row.url);
      if (!address) throw new Error('No video was found on this post. It may be a photo, private or removed.');
      await transcribeRow(row, address);
    } catch (e) {
      patch(row.id, { status: 'failed', error: friendly(e) });
    }
  });
}

let busyGroups = 0;
export function pumpTranscripts() {
  while (busyGroups < GROUPS_AT_ONCE) {
    const rows = db.prepare(`SELECT * FROM transcripts WHERE status = 'queued' ORDER BY id LIMIT ${GROUP}`).all();
    if (!rows.length) return;
    for (const r of rows) patch(r.id, { status: 'scraping', error: null });
    busyGroups += 1;
    processGroup(rows)
      .catch((error) => {
        console.error('[transcripts]', error);
        for (const r of rows) if (one('SELECT status FROM transcripts WHERE id = ?', r.id)?.status !== 'done') patch(r.id, { status: 'failed', error: friendly(error) });
      })
      .finally(() => {
        busyGroups -= 1;
        pumpTranscripts();
      });
  }
}

export function resumeTranscripts() {
  run(`UPDATE transcripts SET status = 'failed', error = 'The server restarted. Retry.' WHERE status IN ('scraping', 'transcribing')`);
  pumpTranscripts();
}

export function enqueue(userId, links) {
  let created = 0;
  let reused = 0;
  for (const url of links) {
    const existing = one('SELECT id, status FROM transcripts WHERE user_id = ? AND url = ?', userId, url);
    if (existing?.status === 'done') {
      reused += 1;
      continue;
    }
    if (existing) {
      if (existing.status === 'failed') {
        patch(existing.id, { status: 'queued', error: null });
        created += 1;
      }
      continue;
    }
    run('INSERT INTO transcripts (user_id, url, short_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', userId, url, shortId(url), now(), now());
    created += 1;
  }
  pumpTranscripts();
  return { created, reused };
}

export function retry(row) {
  patch(row.id, { status: 'queued', error: null });
  pumpTranscripts();
}

/** One Hinglish line per cleaned caption line, so every timestamp keeps its own words. */
export async function makeHinglish(row, lines) {
  const out = await hinglishLines(lines);
  patch(row.id, { hinglish_lines: JSON.stringify(out) });
  return out;
}

/**
 * Real Whisper timings only, tidied: empty lines dropped, ordered by start, no backwards or overlapping ranges.
 * Timing is never invented: with no segments there are no cues. The browser, the exports and the
 * Hinglish lines all use these same cues, so line N always means the same thing.
 */
export function cleanCues(segments) {
  const cues = (Array.isArray(segments) ? segments : [])
    .map((c) => ({ start: Math.max(0, Number(c.start) || 0), end: Number(c.end) || 0, text: String(c.text ?? '').trim() }))
    .filter((c) => c.text)
    .sort((a, b) => a.start - b.start);
  return cues.map((c, i) => {
    let end = c.end > c.start ? c.end : c.start + 0.3;
    const next = cues[i + 1];
    if (next && end > next.start && next.start > c.start) end = next.start;
    return { ...c, end };
  });
}

/** The row as the browser sees it. */
export function shapeTranscript(r) {
  const cues = cleanCues(JSON.parse(r.segments || '[]'));
  const lines = r.hinglish_lines ? JSON.parse(r.hinglish_lines) : null;
  return {
    id: r.id, url: r.url, shortId: r.short_id, status: r.status, error: r.error || '', text: r.text, engine: r.engine,
    cues, hinglish: lines && lines.length === cues.length ? lines : null, hook: r.hook, cta: r.cta, createdAt: r.created_at,
  };
}
