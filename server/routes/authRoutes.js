import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { getSetting, setSetting } from '../db.js';
import { makeToken, readToken, parseCookies, setCookie, clearCookie, startOwnerSession, endOwnerSession, ownerFromReq, rateLimit } from '../auth.js';
import { storage } from '../storage/index.js';
import { httpError } from '../util.js';
import { ownerAvatarUrl } from '../avatars.js';

const safeJson = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

export const authRoutes = express.Router();

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const redirectUri = () => `${config.publicUrl}/auth/google/callback`;

authRoutes.get('/api/session', (req, res) => {
  const s = ownerFromReq(req);
  res.json({
    mode: config.storage,
    authenticated: !!s,
    ownerEmail: s ? getSetting('owner_email') || s.email : null,
    ownerName: s ? getSetting('owner_name') || 'Owner' : null,
    ownerAvatar: s ? ownerAvatarUrl() : null,
    ownerTitle: s ? getSetting('owner_title') || '' : null,
    prefs: s ? safeJson(getSetting('ui_prefs')) : null,
    driveStatus: config.storage === 'drive' ? getSetting('drive_status', 'ok') : null,
  });
});

authRoutes.get('/auth/google', (req, res) => {
  if (config.storage !== 'drive') return res.redirect('/');
  const state = crypto.randomBytes(16).toString('base64url');
  // PKCE: the code Google returns is useless without this verifier, which never leaves our cookie.
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  setCookie(res, 'cr_oauth', makeToken({ state, verifier }, 10 * 60 * 1000), 10 * 60 * 1000);
  const needConsent = req.query.reconnect === '1' || !getSetting('google_refresh_token');
  const url = new URL(config.googleAuthUrl);
  url.search = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: `openid email profile ${DRIVE_SCOPE}`,
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: needConsent ? 'consent' : 'select_account',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  res.redirect(url.toString());
});

// Errors travel in the URL as short codes, and the page maps them to fixed text, so a
// crafted link can't make the sign-in page show an attacker's message.
const AUTH_ERRORS = {
  cancelled: 'Sign-in was cancelled.',
  expired: 'Sign-in expired. Please try again.',
  google: 'Google sign-in failed. Please try again.',
  email: 'Could not read a verified email address from your Google account.',
  account: "This Google account can't sign in to this Cutroom. Choose the account that owns it.",
  drive: 'Google Drive access was not granted. Sign in again and tick the box that lets Cutroom see and manage the files it creates.',
};
export const authErrorMessage = (code) => AUTH_ERRORS[code] || (code ? AUTH_ERRORS.google : '');
const fail = (res, code, detail) => {
  if (detail) console.warn(`[auth] sign-in failed (${code}): ${detail}`);
  res.redirect(`/?authError=${code}`);
};

authRoutes.get('/auth/google/callback', async (req, res) => {
  const saved = readToken(parseCookies(req).cr_oauth);
  clearCookie(res, 'cr_oauth');
  if (req.query.error) return fail(res, req.query.error === 'access_denied' ? 'cancelled' : 'google', String(req.query.error).slice(0, 100));
  if (!saved || saved.state !== req.query.state) return fail(res, 'expired');

  const tokenRes = await fetch(config.googleTokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: String(req.query.code || ''),
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
      ...(saved.verifier ? { code_verifier: saved.verifier } : {}),
    }),
  });
  const tok = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tok.access_token) return fail(res, 'google', `token exchange: ${tok.error || tokenRes.status} ${tok.error_description || ''}`);

  const infoRes = await fetch(config.googleUserinfoUrl, { headers: { authorization: `Bearer ${tok.access_token}` } });
  const info = await infoRes.json().catch(() => ({}));
  const email = String(info.email || '').toLowerCase();
  if (!email || info.email_verified === false) return fail(res, 'email');
  if (email !== config.ownerEmail) return fail(res, 'account', 'a different Google account tried to sign in');
  if (!String(tok.scope || '').split(' ').includes(DRIVE_SCOPE)) return fail(res, 'drive');

  if (tok.refresh_token) setSetting('google_refresh_token', tok.refresh_token);
  if (!getSetting('google_refresh_token')) return res.redirect('/auth/google?reconnect=1');

  setSetting('owner_email', email);
  if (!getSetting('owner_name')) setSetting('owner_name', info.name || email.split('@')[0]);
  // Only the address: the photo itself is copied only if the owner chooses it in their profile.
  setSetting('owner_google_picture', typeof info.picture === 'string' ? info.picture.slice(0, 500) : null);
  setSetting('drive_status', 'ok');
  storage.primeToken(tok.access_token, tok.expires_in);
  try {
    await storage.ensureRoot();
  } catch (e) {
    console.error('[drive] could not create the Cutroom folder:', e.message);
  }
  startOwnerSession(res, email);
  res.redirect('/');
});

authRoutes.post('/auth/password', (req, res) => {
  if (config.storage !== 'local') throw httpError(400, 'Use Google sign-in');
  rateLimit(`login:${req.ip}`);
  const expected = config.adminPassword || getSetting('admin_password_generated');
  const got = String(req.body.password || '');
  const ok = expected && got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  if (!ok) throw httpError(403, 'Wrong password');
  startOwnerSession(res, 'owner@local');
  res.json({ ok: true });
});

authRoutes.post('/auth/logout', (req, res) => {
  endOwnerSession(res);
  res.json({ ok: true });
});
