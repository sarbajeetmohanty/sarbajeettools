// Groq client: Whisper speech-to-text with exact segment timestamps, and Hinglish conversion.
// Keys come from GROQ_API_KEYS in the .env file. They are never logged or sent to the browser.
import { config } from './env.js';

const keys = config.groqKeys.map((value) => ({ value, dead: false, cool: 0 }));
let turn = 0;

export const groqReady = () => keys.some((k) => !k.dead);

const WHISPER = 'https://api.groq.com/openai/v1/audio/transcriptions';
const CHAT = 'https://api.groq.com/openai/v1/chat/completions';
// turbo is several times faster than large-v3 with near-identical accuracy; large-v3 is the fallback.
const WHISPER_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'];

function pickKey() {
  const live = keys.filter((k) => !k.dead && k.cool < Date.now());
  return live.length ? live[turn++ % live.length] : null;
}

/** 401/403 retire a key, 429 rests it for a minute. Returns true when the request should be retried. */
function penalise(key, status) {
  if (status === 401 || status === 403) key.dead = true;
  else if (status === 429) key.cool = Date.now() + 60_000;
  else return status >= 500;
  return true;
}

/** Returns { text, segments: [{ start, end, text }] } for an audio or video file. */
export async function transcribeAudio(buffer, filename = 'reel.mp4', mimeType = 'video/mp4') {
  if (!groqReady()) throw new Error('No Groq key is configured.');
  let last = 'Transcription failed.';
  for (let attempt = 0; attempt < Math.max(keys.length, 2) && attempt < 8; attempt += 1) {
    const key = pickKey();
    if (!key) break;
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimeType }), filename);
    form.append('model', WHISPER_MODELS[attempt < 2 ? 0 : 1]);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    let res;
    try {
      res = await fetch(WHISPER, { method: 'POST', headers: { authorization: `Bearer ${key.value}` }, body: form, signal: AbortSignal.timeout(60_000) });
    } catch {
      last = 'The transcription service took too long.';
      continue;
    }
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const segments = (data.segments || []).map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() }));
      const text = String(data.text || '').trim();
      if (!text) throw new Error('No speech was found in this reel.');
      return { text, segments };
    }
    last = `Groq answered ${res.status}.`;
    if (!penalise(key, res.status)) throw new Error(last);
  }
  throw new Error(last);
}

async function chat(messages, model, temperature) {
  let last = 'Groq is not available right now.';
  for (let attempt = 0; attempt < Math.max(keys.length, 2) && attempt < 6; attempt += 1) {
    const key = pickKey();
    if (!key) break;
    let res;
    try {
      res = await fetch(CHAT, {
        method: 'POST',
        headers: { authorization: `Bearer ${key.value}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, temperature }),
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      continue;
    }
    if (res.ok) return (await res.json().catch(() => ({}))).choices?.[0]?.message?.content ?? '';
    last = `Groq answered ${res.status}.`;
    if (!penalise(key, res.status)) throw new Error(last);
  }
  throw new Error(last);
}

/* ---------- Hinglish ---------- */

export const DEVANAGARI = /[ऀ-ॿ]/;
const LATIN_WORDS = /[A-Za-z][A-Za-z'’]*/g;

// Canonical spellings. Only unambiguous Hindi variants, never a word that is also English.
const SPELLING = {
  nahin: 'nahi', nahee: 'nahi', kyon: 'kyun', kyu: 'kyun', kyonki: 'kyunki', kyuki: 'kyunki', acha: 'accha', achha: 'accha',
  achchha: 'accha', bahot: 'bahut', bohot: 'bahut', bohut: 'bahut', bhee: 'bhi', jyada: 'zyada', jyaada: 'zyada', zyaada: 'zyada',
  kese: 'kaise', kaisey: 'kaise', kuchh: 'kuch', sirph: 'sirf', matlb: 'matlab', zindgi: 'zindagi', jindagi: 'zindagi',
  jindgi: 'zindagi', kyaa: 'kya', haa: 'haan',
};
const SPELLING_RE = new RegExp(`\\b(${Object.keys(SPELLING).join('|')})\\b`, 'gi');

export function normalizeHinglish(text) {
  return text.replace(SPELLING_RE, (m) => {
    const canon = SPELLING[m.toLowerCase()];
    if (!canon) return m;
    if (m === m.toUpperCase() && m.length > 1) return canon.toUpperCase();
    return m[0] === m[0].toUpperCase() ? canon[0].toUpperCase() + canon.slice(1) : canon;
  });
}

/** An answer is accepted only if no Devanagari is left and every English word from the input survived. */
export function hinglishOk(input, output) {
  if (!output.trim() || DEVANAGARI.test(output)) return false;
  const have = new Map();
  for (const w of output.toLowerCase().match(LATIN_WORDS) || []) have.set(w, (have.get(w) || 0) + 1);
  for (const w of input.toLowerCase().match(LATIN_WORDS) || []) {
    const n = have.get(w) || 0;
    if (!n) return false;
    have.set(w, n - 1);
  }
  return true;
}

export const RULES = [
  'You process speech transcripts that may contain Hindi and English.',
  'Your ONLY job is to romanize Hindi/Urdu words (written in Devanagari) into the Latin alphabet.',
  'ABSOLUTE RULES:',
  '1. NEVER translate. Do not change meaning or swap languages.',
  '2. Any word that is already English MUST be copied EXACTLY as it appears (same spelling, case and punctuation).',
  "3. FORBIDDEN substitutions: 'I' -> 'Main', 'my' -> 'mera', 'your' -> 'aapka', 'one' -> 'ek', 'is' -> 'hai', 'and' -> 'aur', 'but' -> 'lekin'. Keep the English word.",
  '4. Convert every Devanagari word using natural everyday Hinglish spelling as people type it on WhatsApp: namaste, kya haal hai, accha, nahi, main, hai, hain, kaise, aap, mera, bahut, lekin, kyunki, toh, bhi, aur.',
  "4a. Plain lowercase Latin letters only. NO diacritics or macrons (write 'kya', never 'kyā'). Keep the same spelling for the same word everywhere.",
  '4b. If a Devanagari word is really an English word written in Devanagari (वीडियो, कंटेंट, सब्सक्राइब, लाइक, शेयर), write it in normal English spelling (video, content, subscribe, like, share), NOT a phonetic transliteration.',
  '4c. After conversion NO Devanagari character may remain.',
  '5. Preserve word order, punctuation and line breaks exactly. Do not merge or split lines.',
  '6. Output ONLY the resulting text. No notes, quotes or markdown.',
].join('\n');

async function romanize(text, attempt) {
  return chat(
    [
      { role: 'system', content: RULES },
      { role: 'user', content: `Romanize only the Hindi/Urdu words. Keep every English word exactly as-is.\n\nInput:\n${text}` },
    ],
    'llama-3.3-70b-versatile',
    attempt === 0 ? 0 : 0.2
  );
}

export async function toHinglish(text) {
  // Nothing to romanize: return it untouched, so English is never altered.
  if (!DEVANAGARI.test(text)) return text;
  let best = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const out = (await romanize(text, attempt)).trim();
    if (hinglishOk(text, out)) return normalizeHinglish(out);
    if (out && !DEVANAGARI.test(out)) best ||= out;
  }
  return best ? normalizeHinglish(best) : text;
}

const flat = (s) => s.replace(/\s*\n+\s*/g, ' ').trim();

/**
 * Hinglish for a list of timed lines. The result always has exactly one line per input line,
 * so every timestamp stays attached to its own words.
 */
export async function toHinglishLines(lines) {
  const out = new Array(lines.length);
  const CHUNK = 20;

  async function oneByOne(from, to) {
    for (let i = from; i < to; i += 1) {
      const t = flat(lines[i]);
      out[i] = t ? flat(await toHinglish(t)) || lines[i] : lines[i];
    }
  }

  for (let from = 0; from < lines.length; from += CHUNK) {
    const to = Math.min(lines.length, from + CHUNK);
    const chunk = lines.slice(from, to).map(flat);
    if (!chunk.some((l) => DEVANAGARI.test(l))) {
      chunk.forEach((l, k) => (out[from + k] = lines[from + k]));
      continue;
    }
    try {
      const res = (await toHinglish(chunk.join('\n'))).split('\n').map((l) => l.trim());
      while (res.length > chunk.length && res.at(-1) === '') res.pop();
      if (res.length === chunk.length) {
        res.forEach((l, k) => {
          const src = lines[from + k];
          out[from + k] = !DEVANAGARI.test(src) ? src : l || src; // lines with no Hindi stay verbatim
        });
        continue;
      }
    } catch {
      /* fall through to one line at a time */
    }
    await oneByOne(from, to);
  }
  return out;
}
