import { config } from './env.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const fail = (status, message) => {
  throw new HttpError(status, message);
};

export function createRouter() {
  const routes = [];
  const add = (method) => (pattern, ...handlers) => {
    const keys = [];
    const regex = new RegExp(
      `^${pattern.replace(/:(\w+)/g, (_, k) => {
        keys.push(k);
        return '([^/]+)';
      })}$`
    );
    routes.push({ method, regex, keys, handlers });
  };
  return {
    get: add('GET'),
    post: add('POST'),
    patch: add('PATCH'),
    del: add('DELETE'),
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = pathname.match(r.regex);
        if (m) return { handlers: r.handlers, params: Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]])) };
      }
      return null;
    },
  };
}

export async function readJson(req, limit = 600_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'That is too much text in one request. Split it into smaller batches.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return body && typeof body === 'object' ? body : {};
  } catch {
    return fail(400, 'Invalid request body.');
  }
}

export function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

export function clientIp(req) {
  if (config.trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || 'unknown';
}

const buckets = new Map();
export function rateLimit(key, max, windowMs) {
  const t = Date.now();
  const hits = (buckets.get(key) || []).filter((h) => t - h < windowMs);
  if (hits.length >= max) fail(429, 'Too many attempts. Please wait a few minutes and try again.');
  hits.push(t);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (t - v[v.length - 1] > 60 * 60_000) buckets.delete(k);
  }
}

/** Trimmed string field with length limits. */
export function text(value, label, { min = 1, max = 200 } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) fail(400, min > 1 ? `${label} must be at least ${min} characters.` : `${label} is required.`);
  if (s.length > max) fail(400, `${label} must be under ${max} characters.`);
  return s;
}
