// Hinglish for timed lines. Uses Groq when a key is set, otherwise Gemini.
// Either way the result has exactly one line per input line, so timestamps stay attached to their words,
// and an answer is only accepted when no Devanagari is left and every English word survived.
import { generateJson } from './gemini.js';
import { groqReady, toHinglishLines as groqLines, RULES, DEVANAGARI, hinglishOk, normalizeHinglish } from './groq.js';

const SCHEMA = { type: 'OBJECT', properties: { lines: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['lines'] };
const CHUNK = 15;

const flat = (s) => String(s ?? '').replace(/\s*\n+\s*/g, ' ').trim();

async function geminiChunk(chunk, attempt) {
  const { data } = await generateJson({
    system: `${RULES}\n\nYou receive a JSON array of lines and must return {"lines": [...]} with EXACTLY the same number of lines, in the same order. Line N of the output is the romanized line N of the input. Never merge, split, drop or add lines.`,
    prompt: JSON.stringify(chunk),
    schema: SCHEMA,
    temperature: attempt === 0 ? 0 : 0.2,
    deadline: 90_000,
  });
  return Array.isArray(data.lines) ? data.lines.map(flat) : [];
}

async function geminiLines(lines) {
  const out = new Array(lines.length);
  for (let from = 0; from < lines.length; from += CHUNK) {
    const src = lines.slice(from, from + CHUNK).map(flat);
    // Lines with no Hindi are already English: keep them word for word.
    const todo = src.map((l, k) => (DEVANAGARI.test(l) ? k : -1)).filter((k) => k >= 0);
    src.forEach((l, k) => !DEVANAGARI.test(l) && (out[from + k] = lines[from + k]));
    if (!todo.length) continue;
    const pending = new Set(todo);
    for (let attempt = 0; attempt < 3 && pending.size; attempt += 1) {
      const ask = [...pending];
      let res = [];
      try {
        res = await geminiChunk(ask.map((k) => src[k]), attempt);
      } catch (error) {
        if (attempt === 2) throw error;
        continue;
      }
      if (res.length !== ask.length) continue; // wrong line count: ask again
      ask.forEach((k, i) => {
        if (hinglishOk(src[k], res[i])) {
          out[from + k] = normalizeHinglish(res[i]);
          pending.delete(k);
        }
      });
    }
    // Anything still unconverted after three tries is left as spoken, never guessed.
    for (const k of pending) out[from + k] = lines[from + k];
  }
  return out;
}

export const hinglishLines = (lines) => (groqReady() ? groqLines(lines) : geminiLines(lines));
