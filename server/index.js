import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, validateConfig } from './config.js';

const problems = validateConfig();
if (problems.length) {
  console.error('\nCutroom cannot start:\n' + problems.map((p) => `  • ${p}`).join('\n') + '\n\nSee README.md for setup.\n');
  process.exit(1);
}

const { getSetting, setSetting } = await import('./db.js');
const { authRoutes } = await import('./routes/authRoutes.js');
const { owner } = await import('./routes/owner.js');
const { review } = await import('./routes/review.js');
const { uploads, cleanupStaleUploads } = await import('./routes/uploads.js');
const { media } = await import('./routes/media.js');
const { HttpError } = await import('./util.js');
const { housekeeping } = await import('./lifecycle.js');

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pub = path.join(root, 'public');
const mods = path.join(root, 'node_modules');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// The import map is inline, so the Content-Security-Policy allows it by hash.
const importMap = JSON.stringify({
  imports: {
    preact: '/vendor/preact/preact.module.js',
    'preact/hooks': '/vendor/preact-hooks/hooks.module.js',
    htm: '/vendor/htm/htm.module.js',
  },
});
const importMapHash = crypto.createHash('sha256').update(importMap).digest('base64');
const indexHtml = fs.readFileSync(path.join(pub, 'index.html'), 'utf8').replace('<!--IMPORTMAP-->', `<script type="importmap">${importMap}</script>`);
const googleOrigins = [...new Set(['https://www.googleapis.com', new URL(config.googleApiBase).origin])].join(' ');
const csp = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${importMapHash}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  `connect-src 'self' ${googleOrigins}`,
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  next();
});

app.use(express.json({ limit: '6mb' }));
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use(authRoutes);
app.use('/api/uploads', uploads);
app.use('/api/r/:token', review);
app.use('/api', owner);
app.use(media);

app.use('/vendor/preact', express.static(path.join(mods, 'preact/dist'), { maxAge: '7d' }));
app.use('/vendor/preact-hooks', express.static(path.join(mods, 'preact/hooks/dist'), { maxAge: '7d' }));
app.use('/vendor/htm', express.static(path.join(mods, 'htm/dist'), { maxAge: '7d' }));
app.use(express.static(pub, { index: false, maxAge: 0 }));

app.get(/^\/(?!api\/|auth\/|media\/|thumb\/|filmstrip\/|vendor\/).*/, (req, res) => {
  res.set('Content-Security-Policy', csp);
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml);
});

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err instanceof HttpError ? err.status : err.status || err.statusCode || 500;
  if (status >= 500) console.error(`[${req.method} ${req.path}]`, err);
  if (res.headersSent) return res.destroy();
  res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? 'Something went wrong on the server' : err.message, ...(err.extra || {}) });
});

if (config.storage === 'local' && !config.adminPassword) {
  let pw = getSetting('admin_password_generated');
  if (!pw) setSetting('admin_password_generated', (pw = crypto.randomBytes(9).toString('base64url')));
  console.log(`\n  No ADMIN_PASSWORD set. Sign in with this generated password: ${pw}\n`);
}

cleanupStaleUploads();
setInterval(cleanupStaleUploads, 6 * 3600 * 1000).unref();

// Auto-delete of unused projects and emptying of Recently deleted (see lifecycle.js).
const runHousekeeping = () => housekeeping().catch((e) => console.error('[cleanup]', e));
setTimeout(runHousekeeping, 30_000).unref();
setInterval(runHousekeeping, Number(process.env.HOUSEKEEPING_INTERVAL_MS) || 3600 * 1000).unref();

app.listen(config.port, () => {
  console.log(`Cutroom is running on ${config.publicUrl} (port ${config.port}, storage: ${config.storage === 'drive' ? 'Google Drive' : 'local disk at ' + config.dataDir})`);
});
