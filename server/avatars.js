// Profile photos: the owner's (one, in settings) and reviewers' (keyed by the private
// key their browser keeps). Images are checked by their first bytes, kept small, and
// served from this site with a locked-down content policy.
import { q, getSetting, setSetting } from './db.js';
import { httpError, newId } from './util.js';

// The browser shrinks photos to 256 px before sending, so real ones are ~10–40 KB.
// Kept under the 256 KB limit for reviewer requests once base64-encoded.
const MAX_BYTES = 150 * 1024;

function sniff(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/** A data: URL from the browser, as { buf, type }. Only JPEG, PNG and WebP. */
export function decodeAvatar(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw httpError(400, 'Choose a JPEG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_BYTES) throw httpError(413, 'That image is too large');
  const type = sniff(buf);
  if (!type) throw httpError(400, 'That file is not a valid image');
  return { buf, type };
}

// ---------- owner ----------
export function ownerAvatarUrl() {
  const v = getSetting('owner_avatar_v');
  return v ? `/avatar/owner?v=${v}` : null;
}
export function setOwnerAvatar(img) {
  setSetting('owner_avatar', img ? `${img.type};${img.buf.toString('base64')}` : null);
  setSetting('owner_avatar_v', img ? String(Date.now()) : null);
}
export function ownerAvatar() {
  const s = getSetting('owner_avatar');
  if (!s) return null;
  const i = s.indexOf(';');
  return { type: s.slice(0, i), buf: Buffer.from(s.slice(i + 1), 'base64') };
}

/** Only when the owner asks: copy the photo of the Google account they signed in with. */
export async function useGooglePhoto() {
  const pictureUrl = getSetting('owner_google_picture');
  if (!pictureUrl) throw httpError(404, 'Your Google account has no profile photo. Sign out and in again if you just added one.');
  const u = new URL(pictureUrl);
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.googleusercontent.com')) throw httpError(400, 'Unexpected photo address');
  const res = await fetch(pictureUrl.replace(/=s\d+(-c)?$/, '') + '=s256-c', { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw httpError(502, "Couldn't load your Google photo");
  const buf = Buffer.from(await res.arrayBuffer());
  const type = buf.length <= MAX_BYTES && sniff(buf);
  if (!type) throw httpError(502, "Your Google photo isn't in a supported format");
  setOwnerAvatar({ buf, type });
}

// ---------- reviewers ----------
export const reviewerAvatarUrl = (id, updatedAt) => (id ? `/avatar/r/${id}?v=${updatedAt}` : null);

export function reviewerProfile(keyHash) {
  if (!keyHash) return null;
  return q.get('SELECT id, updated_at FROM reviewer_profiles WHERE key_hash = ? AND avatar IS NOT NULL', keyHash) || null;
}
export function setReviewerAvatar(keyHash, img) {
  const t = Date.now();
  if (!img) return q.run('UPDATE reviewer_profiles SET avatar = NULL, avatar_type = NULL, updated_at = ? WHERE key_hash = ?', t, keyHash);
  q.run(
    `INSERT INTO reviewer_profiles(id, key_hash, avatar_type, avatar, updated_at) VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(key_hash) DO UPDATE SET avatar_type = excluded.avatar_type, avatar = excluded.avatar, updated_at = excluded.updated_at`,
    newId(), keyHash, img.type, img.buf, t
  );
}
export function reviewerAvatar(id) {
  const r = q.get('SELECT avatar_type, avatar FROM reviewer_profiles WHERE id = ? AND avatar IS NOT NULL', id);
  return r ? { type: r.avatar_type, buf: Buffer.from(r.avatar) } : null;
}
