import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
}

const list = (value) => String(value || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);

export const config = {
  appName: process.env.APP_NAME || 'Hooksmith',
  port: Number(process.env.PORT) || 4600,
  host: process.env.HOST || '127.0.0.1',
  trustProxy: process.env.TRUST_PROXY === '1',
  // Public address, used for search engines and link previews.
  siteUrl: (process.env.SITE_URL || `http://localhost:${Number(process.env.PORT) || 4600}`).replace(/\/+$/, ''),
  contactEmail: (process.env.CONTACT_EMAIL || '').trim(),
  legalName: process.env.LEGAL_NAME || process.env.APP_NAME || 'Hooksmith',
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || 'data'),
  geminiKeys: [...new Set([...list(process.env.GEMINI_API_KEYS), ...list(process.env.GEMINI_API_KEY)])],
  apifyTokens: [...new Set(list(process.env.APIFY_TOKENS))],
  // Optional. Groq Whisper gives exact timestamps and is the fastest way to transcribe a reel.
  groqKeys: [...new Set(list(process.env.GROQ_API_KEYS))],
  geminiModels: list(process.env.GEMINI_MODELS).length
    ? list(process.env.GEMINI_MODELS)
    : [
        'gemini-3.8-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.7-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash',
        'gemini-3.1-flash-lite',
        'gemini-3-flash-preview',
      ],
};
