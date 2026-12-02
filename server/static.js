// Serves the website: pages, assets, and the files search engines ask for.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { config, ROOT } from './env.js';

const PUBLIC = path.join(ROOT, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};
const PAGES = {
  '/': '/index.html',
  '/product': '/product.html',
  '/retention': '/retention.html',
  '/results': '/results.html',
  '/pricing': '/pricing.html',
  '/app': '/app.html',
  '/privacy': '/privacy.html',
  '/terms': '/terms.html',
};
const COMPRESSIBLE = /^(text\/|image\/svg|application\/(json|xml|manifest))/;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Shared pieces of the site (header and footer), kept in one place. */
const PARTIALS = ['header', 'footer'];
const partial = (name) => {
  try {
    return fs.readFileSync(path.join(PUBLIC, 'partials', `${name}.html`), 'utf8');
  } catch {
    return '';
  }
};
const partialStamp = () =>
  PARTIALS.map((n) => {
    try {
      return fs.statSync(path.join(PUBLIC, 'partials', `${n}.html`)).mtimeMs;
    } catch {
      return 0;
    }
  }).join(':');

function fill(markup) {
  const email = escapeHtml(config.contactEmail);
  const values = {
    APP_NAME: escapeHtml(config.appName),
    LEGAL_NAME: escapeHtml(config.legalName),
    SITE_URL: escapeHtml(config.siteUrl),
    YEAR: String(new Date().getFullYear()),
    CONTACT_LINK: email ? `<a href="mailto:${email}">Contact</a>` : '',
    CONTACT: email ? `email <a href="mailto:${email}">${email}</a>` : 'contact the person or team who gave you access',
  };
  const replace = (text) => text.replace(/\{\{(\w+)\}\}/g, (match, key) => values[key] ?? match);
  // The shared header and footer are put in first, then every placeholder inside them is filled too.
  return replace(markup.replace(/\{\{(HEADER|FOOTER)\}\}/g, (m, key) => partial(key.toLowerCase())));
}

/** Small files that depend on settings, so they are built instead of stored. */
const generated = {
  '/robots.txt': () => ({
    type: 'text/plain; charset=utf-8',
    body: `User-agent: *\nDisallow: /app\nDisallow: /api/\nSitemap: ${config.siteUrl}/sitemap.xml\n`,
  }),
  '/sitemap.xml': () => ({
    type: 'application/xml; charset=utf-8',
    body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/product', '/retention', '/results', '/pricing', '/privacy', '/terms']
      .map((p) => `<url><loc>${escapeHtml(config.siteUrl + p)}</loc></url>`)
      .join('')}</urlset>\n`,
  }),
  '/site.webmanifest': () => ({
    type: 'application/manifest+json; charset=utf-8',
    body: JSON.stringify({
      name: config.appName, short_name: config.appName, start_url: '/app', display: 'standalone',
      background_color: '#fafaf9', theme_color: '#fafaf9',
      icons: [{ src: '/img/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    }),
  }),
};

const cache = new Map();

function load(file, type) {
  const { mtimeMs, size } = fs.statSync(file);
  const stamp = `${mtimeMs}:${size}:${type.startsWith('text/html') ? partialStamp() : ''}`;
  const hit = cache.get(file);
  if (hit?.stamp === stamp) return hit;
  let body = fs.readFileSync(file);
  if (type.startsWith('text/html')) body = Buffer.from(fill(body.toString('utf8')));
  const entry = { stamp, ...pack(body, type) };
  cache.set(file, entry);
  return entry;
}

function pack(body, type) {
  const compress = COMPRESSIBLE.test(type) && body.length > 600;
  return {
    type,
    body,
    br: compress ? zlib.brotliCompressSync(body) : null,
    gzip: compress ? zlib.gzipSync(body) : null,
    etag: `"${crypto.createHash('sha1').update(body).digest('base64url')}"`,
  };
}

function reply(req, res, status, entry) {
  const accepts = String(req.headers['accept-encoding'] || '');
  const encoding = entry.br && /\bbr\b/.test(accepts) ? 'br' : entry.gzip && /\bgzip\b/.test(accepts) ? 'gzip' : null;
  const headers = {
    'content-type': entry.type,
    'cache-control': entry.type.startsWith('image/') ? 'public, max-age=86400' : 'no-cache',
    etag: entry.etag,
    vary: 'accept-encoding',
  };
  if (status === 200 && req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  const body = encoding ? entry[encoding] : entry.body;
  if (encoding) headers['content-encoding'] = encoding;
  headers['content-length'] = body.length;
  res.writeHead(status, headers);
  return res.end(req.method === 'HEAD' ? undefined : body);
}

export function serveStatic(req, res, pathname) {
  if (generated[pathname]) {
    const { type, body } = generated[pathname]();
    return reply(req, res, 200, pack(Buffer.from(body), type));
  }
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  // Shared page pieces are not pages of their own.
  if (clean.startsWith('/partials')) return reply(req, res, 404, load(path.join(PUBLIC, '404.html'), TYPES['.html']));
  const file = path.join(PUBLIC, PAGES[clean] || clean);
  const type = TYPES[path.extname(file)];
  const found = type && !file.includes('\0') && file.startsWith(PUBLIC + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile();
  if (found) return reply(req, res, 200, load(file, type));
  return reply(req, res, 404, load(path.join(PUBLIC, '404.html'), TYPES['.html']));
}
