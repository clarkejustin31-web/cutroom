import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { getSetting, setSetting } from '../db.js';
import { makeToken, readToken, parseCookies, setCookie, clearCookie, startOwnerSession, endOwnerSession, ownerFromReq, rateLimit } from '../auth.js';
import { storage } from '../storage/index.js';
import { httpError } from '../util.js';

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
    driveStatus: config.storage === 'drive' ? getSetting('drive_status', 'ok') : null,
  });
});

authRoutes.get('/auth/google', (req, res) => {
  if (config.storage !== 'drive') return res.redirect('/');
  const state = crypto.randomBytes(16).toString('base64url');
  setCookie(res, 'cr_oauth', makeToken({ state }, 10 * 60 * 1000), 10 * 60 * 1000);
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
    login_hint: config.ownerEmail,
    state,
  }).toString();
  res.redirect(url.toString());
});

const fail = (res, msg) => res.redirect(`/?authError=${encodeURIComponent(msg)}`);

authRoutes.get('/auth/google/callback', async (req, res) => {
  const saved = readToken(parseCookies(req).cr_oauth);
  clearCookie(res, 'cr_oauth');
  if (req.query.error) return fail(res, req.query.error === 'access_denied' ? 'Sign-in was cancelled.' : `Google sign-in failed: ${req.query.error}`);
  if (!saved || saved.state !== req.query.state) return fail(res, 'Sign-in expired. Please try again.');

  const tokenRes = await fetch(config.googleTokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: String(req.query.code || ''),
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
    }),
  });
  const tok = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tok.access_token) return fail(res, `Google sign-in failed (${tok.error_description || tok.error || tokenRes.status}).`);

  const infoRes = await fetch(config.googleUserinfoUrl, { headers: { authorization: `Bearer ${tok.access_token}` } });
  const info = await infoRes.json().catch(() => ({}));
  const email = String(info.email || '').toLowerCase();
  if (!email || info.email_verified === false) return fail(res, 'Could not read a verified email from your Google account.');
  if (email !== config.ownerEmail) return fail(res, `You signed in as ${email}, but this Cutroom belongs to ${config.ownerEmail}.`);
  if (!String(tok.scope || '').split(' ').includes(DRIVE_SCOPE)) {
    return fail(res, 'Google Drive access was not granted. Sign in again and tick the box that lets Cutroom see and manage the files it creates.');
  }

  if (tok.refresh_token) setSetting('google_refresh_token', tok.refresh_token);
  if (!getSetting('google_refresh_token')) return res.redirect('/auth/google?reconnect=1');

  setSetting('owner_email', email);
  if (!getSetting('owner_name')) setSetting('owner_name', info.name || email.split('@')[0]);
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
