/**
 * Gemini client with key rotation and model fallback.
 * Free-tier keys fail often (quota, busy model, retired model), so every call
 * walks keys and models until one answers or the deadline passes.
 */
import { config } from './env.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MINUTE = 60_000;

const keys = config.geminiKeys.map((value) => ({ value, dead: false, cool: new Map() }));
const models = config.geminiModels.map((name) => ({ name, dead: false, busyUntil: 0, strikes: 0 }));
const preferred = new Map();
let cursor = Math.floor(Math.random() * Math.max(keys.length, 1));
let searchOffUntil = 0;
let lastGood = { model: null, until: 0 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const usable = (key, model) => !key.dead && (key.cool.get(model) || 0) <= Date.now();

function pickKey(model) {
  const last = preferred.get(model);
  if (last && usable(last, model)) return last;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[cursor++ % keys.length];
    if (usable(key, model)) return key;
  }
  return null;
}

function pickModel(best = false) {
  const t = Date.now();
  const open = (m) => !m.dead && m.busyUntil <= t;
  // Writing a script is worth waiting for: the larger models go first, the light ones last.
  if (best) return models.find((m) => open(m) && !/lite/.test(m.name)) || models.find(open) || null;
  // The model that answered recently goes first, so busy ones are not retried on every call.
  if (lastGood.model && lastGood.until > t && open(lastGood.model)) return lastGood.model;
  return models.find(open) || null;
}

async function request(model, key, body, timeout) {
  const res = await fetch(`${BASE}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data, message: data.error?.message || `HTTP ${res.status}` };
}

/** Records what a failed response says about a key or model. */
function penalise(reply, model, key) {
  const { status, message } = reply;
  if (preferred.get(model.name) === key) preferred.delete(model.name);
  if (status === 429) {
    const long = /per day|billing|current quota/i.test(message);
    key.cool.set(model.name, Date.now() + (long ? 30 * MINUTE : MINUTE));
  } else if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(message))) {
    key.dead = true;
  } else if (status === 404) {
    model.dead = true;
  } else if (status >= 500) {
    model.strikes += 1;
    // "High demand" affects the whole model, so one such reply is enough to move on.
    if (status === 503 || model.strikes >= 2) {
      model.busyUntil = Date.now() + 1.5 * MINUTE;
      model.strikes = 0;
    }
  } else {
    return false;
  }
  return true;
}

const readText = (data) =>
  (data.candidates?.[0]?.content?.parts || [])
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('');

/** Returns { data, model } where data matches the response schema. */
export async function generateJson({ system, prompt, schema, images = [], files = [], temperature = 0.7, deadline = 240_000, best = false, attemptMs = 75_000 }) {
  if (!keys.length) throw new Error('No Gemini API key is configured. Add GEMINI_API_KEYS to the .env file.');
  const end = Date.now() + deadline;
  let lastMessage = 'No response';
  let attempts = 0;
  let wasted = 0;
  while (Date.now() < end && attempts < 80) {
    // After three failures on the larger models, use whatever answers.
    const model = pickModel(best && wasted < 3);
    if (!model) {
      if (models.every((m) => m.dead)) break;
      await sleep(3000);
      continue;
    }
    const key = pickKey(model.name);
    if (!key) {
      if (keys.every((k) => k.dead)) break;
      model.busyUntil = Date.now() + MINUTE / 2;
      continue;
    }
    attempts += 1;
    let reply;
    try {
      reply = await request(
        model.name,
        key.value,
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }, ...images.map((inlineData) => ({ inlineData })), ...files.map((fileData) => ({ fileData }))] }],
          generationConfig: { temperature, maxOutputTokens: 40000, responseMimeType: 'application/json', responseSchema: schema },
        },
        Math.max(15_000, Math.min(attemptMs, end - Date.now()))
      );
    } catch (error) {
      lastMessage = error.name === 'TimeoutError' ? 'The model took too long' : 'Network error while reaching Gemini';
      console.warn(`[gemini] ${model.name}: ${lastMessage}`);
      penalise({ status: 503, message: lastMessage }, model, key);
      await sleep(500);
      continue;
    }
    if (reply.ok) {
      try {
        const data = JSON.parse(readText(reply.data));
        model.strikes = 0;
        preferred.set(model.name, key);
        lastGood = { model, until: Date.now() + 10 * MINUTE };
        return { data, model: model.name };
      } catch {
        lastMessage = 'The model returned an incomplete answer';
        penalise({ status: 500, message: lastMessage }, model, key);
        continue;
      }
    }
    lastMessage = reply.message;
    wasted += 1;
    console.warn(`[gemini] ${model.name}: ${reply.status} ${lastMessage.slice(0, 90)}`);
    if (!penalise(reply, model, key)) throw new Error(`Gemini rejected the request: ${lastMessage}`);
  }
  console.error('[gemini] gave up:', lastMessage);
  throw new Error('Gemini is busy or out of quota right now. Please try again in a few minutes.');
}

/**
 * Live Google Search grounding. Returns null when no key has search quota,
 * so the caller can carry on without it.
 */
export async function searchWeb(prompt) {
  if (!keys.length || Date.now() < searchOffUntil) return null;
  const live = models.filter((m) => !m.dead).slice(0, 6);
  for (let i = 0; i < Math.min(6, keys.length) && live.length; i++) {
    const model = live[i % live.length];
    const key = keys[(cursor + i * 7) % keys.length];
    if (key.dead) continue;
    try {
      const reply = await request(
        model.name,
        key.value,
        { contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }] },
        45_000
      );
      if (!reply.ok) continue;
      const notes = readText(reply.data);
      const sources = (reply.data.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
        .map((c) => c.web)
        .filter((w) => w?.uri)
        .map((w) => ({ title: w.title || w.uri, url: w.uri }))
        .slice(0, 8);
      if (notes && sources.length) return { notes, sources };
    } catch {
      /* try the next key */
    }
  }
  searchOffUntil = Date.now() + 30 * MINUTE;
  return null;
}

export const geminiStatus = () => ({
  keys: keys.length,
  rejectedKeys: keys.filter((k) => k.dead).length,
  models: models.map((m) => ({ name: m.name, state: m.dead ? 'unavailable' : m.busyUntil > Date.now() ? 'busy' : 'ready' })),
  liveSearch: Date.now() < searchOffUntil ? 'no quota' : 'will try',
});
