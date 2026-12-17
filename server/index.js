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
const { ownerFromReq } = await import('./auth.js');
const { homePage, privacyPage, termsPage, pageCsp } = await import('./pages.js');
const { authErrorMessage } = await import('./routes/authRoutes.js');
const { ownerAvatar, reviewerAvatar } = await import('./avatars.js');
const { startEmailQueue } = await import('./notify.js');

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pub = path.join(root, 'public');
const mods = path.join(root, 'node_modules');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// A live site on its own domain also answers on the host's address (such as
// *.onrender.com). Send those visitors to the real domain, so sign-in, cookies and
// review links only ever use it. Local setups (plain http) are left alone.
const canonicalHost = (() => {
  try {
    const u = new URL(config.publicUrl);
    return u.protocol === 'https:' ? u.host : null;
  } catch {
    return null;
  }
})();
app.use((req, res, next) => {
  if (!canonicalHost || req.path === '/healthz' || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  if (String(req.headers.host || '').toLowerCase() === canonicalHost) return next();
  res.redirect(301, `${config.publicUrl}${req.originalUrl}`);
});

// The import map is inline, so the Content-Security-Policy allows it by hash.
const importMap = JSON.stringify({
  imports: {
    preact: '/vendor/preact/preact.module.js',
    'preact/hooks': '/vendor/preact-hooks/hooks.module.js',
    htm: '/vendor/htm/htm.module.js',
  },
});
const importMapHash = crypto.createHash('sha256').update(importMap).digest('base64');
const fontLink = config.adobeFontsKit ? `<link rel="stylesheet" href="https://use.typekit.net/${config.adobeFontsKit}.css">\n  ` : '';
const indexHtml = fs
  .readFileSync(path.join(pub, 'index.html'), 'utf8')
  .replace('<!--IMPORTMAP-->', `<script type="importmap">${importMap}</script>`)
  .replace('<link rel="stylesheet" href="/css/app.css">', `${fontLink}<link rel="stylesheet" href="/css/app.css">`);
// Adobe Fonts: the stylesheet comes from use.typekit.net, which imports a page-view counter from p.typekit.net.
const fontStyle = config.adobeFontsKit ? ' https://use.typekit.net https://p.typekit.net' : '';
const fontSrc = config.adobeFontsKit ? "font-src 'self' https://use.typekit.net" : "font-src 'self'";
const googleOrigins = [...new Set(['https://www.googleapis.com', new URL(config.googleApiBase).origin])].join(' ');
const csp = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${importMapHash}'`,
  `style-src 'self' 'unsafe-inline'${fontStyle}`,
  fontSrc,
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
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (config.secureCookies) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});

// Reviewers only ever send small JSON (names, comments, drawings). The owner's upload
// "finish" call carries a thumbnail and filmstrip, up to about 5.4 MB.
app.use('/api/r', express.json({ limit: '256kb' }));
app.use(express.json({ limit: '6mb' }));
app.get('/healthz', (req, res) => res.json({ ok: true }));

// ---- public pages ----
const sendPage = (res, html) => {
  res.set('Content-Security-Policy', pageCsp);
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(html);
};
app.get('/privacy', (req, res) => sendPage(res, privacyPage()));
app.get('/terms', (req, res) => sendPage(res, termsPage()));
app.get('/robots.txt', (req, res) =>
  res.type('text/plain').send(`User-agent: *\nAllow: /$\nAllow: /privacy\nAllow: /terms\nAllow: /css/site.css\nAllow: /favicon.ico\nAllow: /favicon-32.png\nAllow: /favicon-48.png\nAllow: /icon-96.png\nAllow: /apple-touch-icon.png\nDisallow: /\nSitemap: ${config.publicUrl}/sitemap.xml\n`)
);
app.get('/sitemap.xml', (req, res) =>
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/privacy', '/terms'].map((p) => `<url><loc>${config.publicUrl}${p}</loc></url>`).join('')}</urlset>\n`
  )
);
// The home page: signed-out visitors get the public page; the owner gets the app.
app.get('/', (req, res, next) => {
  if (config.storage !== 'drive' || ownerFromReq(req)) return next();
  sendPage(res, homePage({ authError: authErrorMessage(req.query.authError) }));
});
// Profile photos. Checked to be real JPEG/PNG/WebP when saved; served so they can't run as pages.
const sendAvatar = (res, img) => {
  if (!img) return res.status(404).end();
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  res.set('Cache-Control', 'private, max-age=86400');
  res.type(img.type).send(img.buf);
};
app.get('/avatar/owner', (req, res) => sendAvatar(res, ownerAvatar()));
app.get('/avatar/r/:id', (req, res) => sendAvatar(res, reviewerAvatar(String(req.params.id))));
app.use(authRoutes);
app.use('/api/uploads', uploads);
app.use('/api/r/:token', review);
app.use('/api', owner);
app.use(media);

app.use('/vendor/preact', express.static(path.join(mods, 'preact/dist'), { maxAge: '7d' }));
app.use('/vendor/preact-hooks', express.static(path.join(mods, 'preact/hooks/dist'), { maxAge: '7d' }));
app.use('/vendor/htm', express.static(path.join(mods, 'htm/dist'), { maxAge: '7d' }));
app.use(express.static(pub, { index: false, maxAge: 0 }));

app.get(/^\/(?!api\/|auth\/|media\/|thumb\/|filmstrip\/|vendor\/|avatar\/).*/, (req, res) => {
  res.set('Content-Security-Policy', csp);
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml);
});

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err instanceof HttpError ? err.status : err.status || err.statusCode || 500;
  // Review-link tokens are passwords in all but name: keep them out of the logs.
  if (status >= 500) console.error(`[${req.method} ${req.path.replace(/^(\/api)?\/r\/[^/]+/, '$1/r/[link]')}]`, err);
  if (res.headersSent) return res.destroy();
  // Reviewers and anonymous visitors never see internal error details.
  const isOwner = !!ownerFromReq(req);
  const hide = status >= 500 && (!(err instanceof HttpError) || !isOwner);
  res.status(status).json({ error: hide ? 'Something went wrong on the server. Please try again.' : err.message, ...(err.extra || {}) });
});

if (config.storage === 'local' && !config.adminPassword) {
  let pw = getSetting('admin_password_generated');
  if (!pw) setSetting('admin_password_generated', (pw = crypto.randomBytes(9).toString('base64url')));
  console.log(`\n  No ADMIN_PASSWORD set. Sign in with this generated password: ${pw}\n`);
}

cleanupStaleUploads();
setInterval(cleanupStaleUploads, 6 * 3600 * 1000).unref();
startEmailQueue();

// Auto-delete of unused projects and emptying of Recently deleted (see lifecycle.js).
const runHousekeeping = () => housekeeping().catch((e) => console.error('[cleanup]', e));
setTimeout(runHousekeeping, 30_000).unref();
setInterval(runHousekeeping, Number(process.env.HOUSEKEEPING_INTERVAL_MS) || 3600 * 1000).unref();

app.listen(config.port, () => {
  console.log(`Cutroom is running on ${config.publicUrl} (port ${config.port}, storage: ${config.storage === 'drive' ? 'Google Drive' : 'local disk at ' + config.dataDir})`);
});
