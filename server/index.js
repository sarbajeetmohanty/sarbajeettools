import http from 'node:http';
import { config } from './env.js';
import { createRouter, readJson, send, HttpError, fail } from './http.js';
import { setupCode } from './auth.js';
import { resumeJobs } from './jobs.js';
import { serveStatic } from './static.js';
import authRoutes from './routes/auth.js';
import hookRoutes from './routes/hooks.js';
import generateRoutes from './routes/generate.js';
import adminRoutes from './routes/admin.js';
import formatRoutes from './routes/formats.js';
import reviewRoutes from './routes/reviews.js';
import postRoutes from './routes/posts.js';
import feedbackRoutes from './routes/feedback.js';
import observationRoutes from './routes/observations.js';
import transcriptRoutes from './routes/transcripts.js';
import { resumeTranscripts } from './transcripts.js';

const router = createRouter();
[authRoutes, hookRoutes, generateRoutes, adminRoutes, formatRoutes, reviewRoutes, postRoutes, feedbackRoutes, observationRoutes, transcriptRoutes].forEach((register) => register(router));

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-src https://www.youtube-nocookie.com https://www.instagram.com; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(SECURITY)) res.setHeader(name, value);
  if (/^https:/i.test(config.siteUrl) || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https')) {
    res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }

  try {
    const url = new URL(req.url, 'http://local');
    const pathname = decodeURIComponent(url.pathname);
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Method not allowed.');
      return serveStatic(req, res, pathname);
    }
    const route = router.match(req.method, pathname);
    if (!route) fail(404, 'Not found.');
    const ctx = { req, res, params: route.params, query: url.searchParams, body: {}, user: null };
    if (req.method !== 'GET') {
      // A custom header cannot be sent cross-site without CORS approval, which this server never grants.
      if (req.headers['x-requested-with'] !== 'app') fail(403, 'Request blocked.');
      // A retention graph picture needs more room than ordinary requests.
      ctx.body = await readJson(req, pathname === '/api/reviews' ? 4_500_000 : pathname === '/api/formats' || /^\/api\/formats\/\d+$/.test(pathname) ? 6_000_000 : /^\/api\/hooks\/\d+\/clip$/.test(pathname) ? 20_500_000 : undefined);
    }
    let result;
    for (const handler of route.handlers) result = await handler(ctx);
    if (!res.writableEnded) send(res, 200, result); // some routes send a file themselves
  } catch (error) {
    const status = error instanceof HttpError ? error.status : error instanceof URIError ? 400 : 500;
    if (status === 500) console.error(error);
    if (res.headersSent) return res.end();
    send(res, status, {
      error: status === 500 ? 'Something went wrong on our side.' : error instanceof URIError ? 'Invalid address.' : error.message,
    });
  }
});

server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `\n  Port ${config.port} is already in use. The site may already be running: http://localhost:${config.port}\n`
      : error
  );
  process.exit(1);
});

process.on('unhandledRejection', (error) => console.error('[unhandled]', error));

server.listen(config.port, config.host, () => {
  console.log(`\n  ${config.appName} is running at http://localhost:${config.port}`);
  console.log(`  Gemini keys loaded: ${config.geminiKeys.length}`);
  const code = setupCode();
  if (code) {
    console.log(`\n  First run: open http://localhost:${config.port}/app and create the main admin.`);
    console.log(`  Setup code: ${code}\n`);
  }
  resumeJobs();
  resumeTranscripts();
});
