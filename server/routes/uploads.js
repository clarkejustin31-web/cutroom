// Chunked, resumable uploads. Bytes go browser -> Google Drive directly when possible,
// otherwise browser -> this server -> Google Drive, 8 MB at a time.
import express from 'express';
import { config } from '../config.js';
import { q, tx } from '../db.js';
import { requireOwner } from '../auth.js';
import { storage } from '../storage/index.js';
import { httpError, newId, baseName, kindOf, cleanName, GB } from '../util.js';
import { getProject, getFolder, getAsset, storageUsed, storageReserved, storageLimit, assetCardById, touchAsset, touchProject } from '../model.js';

export const uploads = express.Router();
uploads.use(requireOwner);

const fmtGb = (b) => `${(b / GB).toFixed(b < 10 * GB ? 2 : 1)} GB`;

function getUpload(id) {
  const u = q.get('SELECT * FROM uploads WHERE id = ?', id);
  if (!u) throw httpError(404, 'Upload not found');
  if (u.status !== 'pending') throw httpError(409, 'Upload already finished');
  return u;
}

uploads.post('/', async (req, res) => {
  const b = req.body;
  const project = getProject(b.projectId);
  const size = Math.floor(Number(b.size));
  if (!(size > 0)) throw httpError(400, 'Empty files cannot be uploaded');
  const folderId = b.folderId || null;
  if (folderId && getFolder(folderId).project_id !== project.id) throw httpError(400, 'Folder is in another project');
  const assetId = b.assetId || null;
  if (assetId && getAsset(assetId).project_id !== project.id) throw httpError(400, 'Asset is in another project');
  touchProject(project.id); // an upload in progress keeps the project from being auto-deleted

  const limit = storageLimit();
  const used = storageUsed() + storageReserved();
  if (used + size > limit) {
    throw httpError(413, `Not enough space: this file is ${fmtGb(size)} but only ${fmtGb(Math.max(0, limit - used))} of your ${fmtGb(limit)} allowance is left. Delete old versions or raise the limit in Settings.`);
  }

  const name = cleanName(b.name, 'Untitled').replace(/[\\/]/g, '_');
  const mime = String(b.mime || '').slice(0, 120) || 'application/octet-stream';
  const id = newId();
  const parentId = await storage.ensureProjectFolder(project);
  const origin = storage.supportsDirectUpload && config.directUploads ? req.headers.origin || config.publicUrl : null;
  const { session, directUrl } = await storage.createUpload({ uploadId: id, name, mime, size, parentId, origin });
  q.run(
    'INSERT INTO uploads(id, project_id, folder_id, asset_id, file_name, mime, size, session, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, project.id, folderId, assetId, name, mime, size, session, Date.now()
  );
  res.json({ uploadId: id, directUrl: origin ? directUrl : null, chunkSize: config.chunkSize });
});

uploads.put('/:id/chunk', express.raw({ type: () => true, limit: config.chunkSize + 1024 * 1024 }), async (req, res) => {
  const u = getUpload(req.params.id);
  const offset = Number(req.query.offset);
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!(offset >= 0) || !buffer.length || offset + buffer.length > u.size) throw httpError(400, 'Bad chunk');
  const r = await storage.uploadChunk(u.session, { offset, total: u.size, buffer });
  if (r.done) q.run('UPDATE uploads SET storage_file_id = ? WHERE id = ?', r.fileId, u.id);
  res.json({ done: r.done, received: r.received });
});

uploads.get('/:id/status', async (req, res) => {
  const u = getUpload(req.params.id);
  if (u.storage_file_id) return res.json({ done: true, received: u.size });
  const r = await storage.uploadStatus(u.session, u.size);
  if (r.done) q.run('UPDATE uploads SET storage_file_id = ? WHERE id = ?', r.fileId, u.id);
  res.json({ done: r.done, received: r.received });
});

function decodeImage(dataUrl, maxBytes) {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  return buf.length <= maxBytes ? buf : null;
}

uploads.post('/:id/complete', async (req, res) => {
  const u = getUpload(req.params.id);
  const b = req.body || {};
  const fileId = u.storage_file_id || b.fileId;
  if (!fileId) throw httpError(400, 'The upload has not finished yet');
  const f = await storage.verifyFile(fileId);
  if (f.trashed || f.size !== u.size || (storage.name === 'drive' && f.uploadId !== u.id)) {
    throw httpError(400, 'The uploaded file does not match this upload');
  }
  const m = b.meta || {};
  const num = (x, lo, hi) => (Number.isFinite(Number(x)) && Number(x) >= lo && Number(x) <= hi ? Number(x) : null);
  const kind = kindOf(u.mime, u.file_name);
  const thumb = decodeImage(b.thumb, 1024 * 1024);
  const strip = decodeImage(b.filmstrip, 3 * 1024 * 1024);
  // Waveform bars for audio cards, worked out in the uploader's browser.
  const peaks =
    kind === 'audio' && Array.isArray(b.peaks) && b.peaks.length >= 8 && b.peaks.length <= 128
      ? b.peaks.map((x) => Math.round(Math.min(100, Math.max(0, Number(x) || 0)))).join(',')
      : null;

  let assetId = u.asset_id;
  if (assetId && !q.get('SELECT id FROM assets WHERE id = ?', assetId)) assetId = null; // stack was deleted mid-upload
  const versionId = newId();
  tx(() => {
    const t = Date.now();
    if (!assetId) {
      assetId = newId();
      const folderOk = u.folder_id && q.get('SELECT id FROM folders WHERE id = ?', u.folder_id);
      q.run(
        'INSERT INTO assets(id, project_id, folder_id, name, status, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
        assetId, u.project_id, folderOk ? u.folder_id : null, baseName(u.file_name), 'none', t, t
      );
    } else {
      // New version on top of an existing stack: the stack takes the new file's name, and an
      // approval / change request on the old version no longer applies.
      q.run(
        "UPDATE assets SET name = ?, status = CASE WHEN status IN ('approved', 'changes') THEN 'needs_review' ELSE status END WHERE id = ?",
        baseName(u.file_name), assetId
      );
    }
    const pos = q.get('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM versions WHERE asset_id = ?', assetId).n;
    q.run(
      `INSERT INTO versions(id, asset_id, position, storage_file_id, file_name, mime, kind, size, duration, width, height, fps, playable, thumb, filmstrip, filmstrip_frames, peaks, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      versionId, assetId, pos, fileId, u.file_name, u.mime, kind, u.size,
      num(m.duration, 0, 1e7), num(m.width, 1, 100000), num(m.height, 1, 100000), num(m.fps, 1, 1000),
      m.playable === false ? 0 : 1, thumb, strip, strip ? num(b.filmstripFrames, 1, 100) : null, peaks, t
    );
    q.run("UPDATE uploads SET status = 'done', storage_file_id = ? WHERE id = ?", fileId, u.id);
    touchAsset(assetId);
  });
  res.json({ asset: assetCardById(assetId), versionId });
});

uploads.delete('/:id', async (req, res) => {
  const u = q.get('SELECT * FROM uploads WHERE id = ?', req.params.id);
  if (u && u.status === 'pending') {
    await storage.cancelUpload(u.session).catch(() => {});
    if (u.storage_file_id) await storage.remove(u.storage_file_id).catch(() => {});
    q.run('DELETE FROM uploads WHERE id = ?', u.id);
  }
  res.json({ ok: true });
});

export function cleanupStaleUploads() {
  const cutoff = Date.now() - 7 * 864e5;
  const stale = q.all("SELECT * FROM uploads WHERE status = 'pending' AND created_at < ?", cutoff);
  for (const u of stale) storage.cancelUpload(u.session).catch(() => {});
  q.run("DELETE FROM uploads WHERE (status = 'pending' AND created_at < ?) OR (status = 'done' AND created_at < ?)", cutoff, cutoff);
}
