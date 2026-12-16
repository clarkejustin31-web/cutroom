import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { getSetting, setSetting } from './db.js';
import { httpError } from './util.js';

let SECRET = config.sessionSecret;
if (!SECRET) {
  SECRET = getSetting('session_secret');
  if (!SECRET) {
    SECRET = crypto.randomBytes(32).toString('base64url');
    setSetting('session_secret', SECRET);
  }
}

export const sign = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');

function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

export function makeToken(payload, ttlMs) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${sign(body)}`;
}
export function readToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !safeEqual(sign(body), sig)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function setCookie(res, name, value, maxAgeMs) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeMs !== undefined) parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  if (config.secureCookies) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}
export const clearCookie = (res, name) => setCookie(res, name, '', 0);

const SESSION_COOKIE = 'cr_session';
const SESSION_TTL = 30 * 24 * 3600 * 1000;

// A random value stored with the install. Every owner session carries it, and signing
// out replaces it, so a copied or stolen session cookie stops working everywhere.
function sessionEpoch() {
  let e = getSetting('session_epoch');
  if (!e) setSetting('session_epoch', (e = crypto.randomBytes(12).toString('base64url')));
  return e;
}
export function startOwnerSession(res, email) {
  setCookie(res, SESSION_COOKIE, makeToken({ role: 'owner', email, sv: sessionEpoch() }, SESSION_TTL), SESSION_TTL);
}
export function ownerFromReq(req) {
  const t = readToken(parseCookies(req)[SESSION_COOKIE]);
  if (!t || t.role !== 'owner' || t.sv !== sessionEpoch()) return null;
  // A session is only valid for the account that owns this install.
  const owner = getSetting('owner_email');
  if (config.storage === 'drive' && (!owner || owner !== t.email)) return null;
  return t;
}
export function endOwnerSession(res) {
  setSetting('session_epoch', crypto.randomBytes(12).toString('base64url'));
  clearCookie(res, SESSION_COOKIE);
}
export function requireOwner(req, res, next) {
  const s = ownerFromReq(req);
  if (!s) return next(httpError(401, 'Sign in required'));
  req.owner = s;
  next();
}

// ---- Share-link unlock cookies (for password-protected review links) ----
export function unlockShare(res, share) {
  const ttl = 7 * 24 * 3600 * 1000;
  setCookie(res, `cr_s_${share.id}`, makeToken({ share: share.id, ph: (share.password_hash || '').slice(-12) }, ttl), ttl);
}
export function shareUnlocked(req, share) {
  if (!share.password_hash) return true;
  const t = readToken(parseCookies(req)[`cr_s_${share.id}`]);
  // Changing the password (hash) invalidates old unlocks.
  return !!t && t.share === share.id && t.ph === share.password_hash.slice(-12);
}

// ---- Passwords (scrypt) ----
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = crypto.scryptSync(String(pw), salt, 32).toString('base64url');
  return `${salt}:${hash}`;
}
const scryptAsync = promisify(crypto.scrypt);
// Async so a stream of password guesses can't stall every other request.
export async function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const got = (await scryptAsync(String(pw).slice(0, 200), salt, 32)).toString('base64url');
  return safeEqual(got, hash);
}

// ---- Signed media URLs ----
// Video/thumbnail URLs carry a signature so <video src> works for clients without
// cookies or headers. Expiry snaps to 12h windows so URLs stay cacheable.
// URLs handed out through a review link carry that link's id, so switching the link
// off, letting it expire or turning downloads off also stops its media URLs.
const WINDOW = 12 * 3600 * 1000;
export function signedUrl(kind, versionId, { download = false, share = null } = {}) {
  const exp = (Math.floor(Date.now() / WINDOW) + 2) * WINDOW;
  const d = download ? 1 : 0;
  const h = share || '';
  const s = sign(`${kind}:${versionId}:${exp}:${d}:${h}`);
  return `/${kind}/${versionId}?e=${exp}&d=${d}${h ? `&h=${h}` : ''}&s=${s}`;
}
export function checkSignedUrl(kind, versionId, query) {
  const exp = Number(query.e);
  const d = query.d === '1' ? 1 : 0;
  const h = typeof query.h === 'string' ? query.h : '';
  if (!exp || exp < Date.now()) return null;
  if (!safeEqual(sign(`${kind}:${versionId}:${exp}:${d}:${h}`), String(query.s || ''))) return null;
  return { download: d === 1, shareId: h || null };
}

// Tiny in-memory limiter for password guesses.
const attempts = new Map();
export function rateLimit(key, max = 10, windowMs = 10 * 60 * 1000) {
  const t = Date.now();
  const a = (attempts.get(key) || []).filter((x) => x > t - windowMs);
  if (a.length >= max) throw httpError(429, 'Too many attempts. Try again in a few minutes.');
  a.push(t);
  attempts.set(key, a);
}
// Forget old entries so the map can't grow without limit.
setInterval(() => {
  const cutoff = Date.now() - 3600 * 1000;
  for (const [k, a] of attempts) if (!a.length || a[a.length - 1] < cutoff) attempts.delete(k);
}, 10 * 60 * 1000).unref();
