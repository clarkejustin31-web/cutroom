// Streams video from storage with HTTP range support so the player can seek.
import express from 'express';
import { q } from '../db.js';
import { checkSignedUrl } from '../auth.js';
import { storage } from '../storage/index.js';
import { httpError } from '../util.js';

export const media = express.Router();

// Only these are shown in the browser. Anything else (HTML, SVG, PDF, documents) is
// sent as a download, so an uploaded file can never run scripts on this site.
const INLINE = /^(video|audio)\/[\w.+-]+$|^image\/(png|jpeg|gif|webp|avif|bmp)$/i;
const MEDIA_CSP = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox";

function shareStillAllows(shareId, download) {
  if (!shareId) return true;
  const s = q.get('SELECT disabled, expires_at, allow_download FROM shares WHERE id = ?', shareId);
  if (!s || s.disabled || (s.expires_at && s.expires_at < Date.now())) return false;
  return !download || !!s.allow_download;
}

media.get('/media/:vid', async (req, res) => {
  const ok = checkSignedUrl('media', req.params.vid, req.query);
  if (!ok) throw httpError(403, 'This link has expired. Reload the page.');
  if (!shareStillAllows(ok.shareId, ok.download)) throw httpError(403, 'This review link is no longer active.');
  const v = q.get(
    `SELECT v.id, v.storage_file_id, v.file_name, v.mime FROM versions v JOIN assets a ON a.id = v.asset_id
     JOIN projects p ON p.id = a.project_id WHERE v.id = ? AND p.deleted_at IS NULL`,
    req.params.vid
  );
  if (!v) throw httpError(404, 'File not found');

  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  const r = await storage.openRead(v.storage_file_id, range, ac.signal);

  res.status(r.status);
  res.set('Accept-Ranges', 'bytes');
  const inline = INLINE.test(v.mime || '');
  res.set('Content-Type', inline ? v.mime : 'application/octet-stream');
  res.set('Content-Security-Policy', MEDIA_CSP);
  res.set('Cache-Control', 'private, max-age=3600');
  for (const h of ['content-length', 'content-range']) if (r.headers[h]) res.set(h, r.headers[h]);
  if (ok.download || !inline) res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(v.file_name)}`);
  if (!r.body) return res.end();
  r.body.on('error', () => res.destroy());
  r.body.pipe(res);
});

for (const kind of ['thumb', 'filmstrip']) {
  media.get(`/${kind}/:vid`, (req, res) => {
    if (!checkSignedUrl(kind, req.params.vid, req.query)) throw httpError(403, 'Expired');
    const row = q.get(`SELECT ${kind} AS img FROM versions WHERE id = ?`, req.params.vid);
    if (!row?.img) throw httpError(404, 'No image');
    res.set('Content-Type', 'image/jpeg');
    res.set('Content-Security-Policy', MEDIA_CSP);
    res.set('Cache-Control', 'private, max-age=86400, immutable');
    res.send(Buffer.from(row.img));
  });
}
