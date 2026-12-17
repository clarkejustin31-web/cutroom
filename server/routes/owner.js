import express from 'express';
import { config } from '../config.js';
import { q, tx, getSetting, setSetting } from '../db.js';
import { requireOwner, hashPassword, signedUrl } from '../auth.js';
import { storage } from '../storage/index.js';
import { GB, httpError, newId, cleanName, baseName } from '../util.js';
import {
  STATUSES, getProject, getFolder, getAsset, getVersion, getComment, folderChain, descendantFolderIds,
  listAssets, listFolders, versionList, commentList, cleanCommentInput, renumber, removeFilesLater,
  touchAsset, touchProject, storageSummary, storageLimit, assetCardById, toggleLike,
} from '../model.js';
import {
  autoDeleteSettings, cleanupState, markReminderSeen, moveToTrash, restoreFromTrash, deleteForever, trashList,
  AUTO_DELETE_CHOICES, NOTICE_DAYS, RESTORE_DAYS,
} from '../lifecycle.js';
import { exportComments } from '../export.js';
import { decodeAvatar, setOwnerAvatar, ownerAvatarUrl, useGooglePhoto, reviewerAvatarUrl } from '../avatars.js';
import {
  listNotifications, markRead, unreadCount, notifyPrefs, setNotifyPrefs, emailStatus, sendTestEmail,
} from '../notify.js';

export const owner = express.Router();
owner.use(requireOwner);

const ownerName = () => getSetting('owner_name') || 'Owner';

// ---------------- overview & projects ----------------
owner.get('/overview', (req, res) => {
  const projects = q.all(`
    SELECT p.id, p.name, p.created_at, p.updated_at, p.active_at, p.keep_forever, p.warned_at,
      (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
      (SELECT COALESCE(SUM(v.size), 0) FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.project_id = p.id) AS size,
      (SELECT COUNT(*) FROM comments c JOIN versions v ON v.id = c.version_id JOIN assets a ON a.id = v.asset_id
        WHERE a.project_id = p.id AND c.seen = 0 AND c.is_owner = 0) AS unseen
    FROM projects p WHERE p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE`);
  const auto = autoDeleteSettings();
  const now = Date.now();
  const trash = q.get(`SELECT COUNT(*) AS n, COALESCE(SUM((SELECT COALESCE(SUM(v.size), 0) FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.project_id = p.id)), 0) AS size
    FROM projects p WHERE p.deleted_at IS NOT NULL`);
  res.json({
    projects: projects.map((p) => ({
      id: p.id, name: p.name, assetCount: p.asset_count, size: p.size, unseen: p.unseen, createdAt: p.created_at, updatedAt: p.updated_at,
      keepForever: !!p.keep_forever, cleanup: cleanupState(p, auto, now),
    })),
    storage: storageSummary(),
    notificationsUnread: unreadCount(),
    autoDelete: { ...auto, noticeDays: NOTICE_DAYS, restoreDays: RESTORE_DAYS },
    trash: { count: trash.n, size: trash.size },
  });
});

// The signed-in home page: what needs attention across every project.
// Projects in Recently deleted are left out.
owner.get('/dashboard', (req, res) => {
  const statusCounts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of q.all('SELECT a.status, COUNT(*) AS n FROM assets a JOIN projects p ON p.id = a.project_id WHERE p.deleted_at IS NULL GROUP BY a.status')) statusCounts[r.status] = r.n;
  const comments = q.all(`
    SELECT c.id, c.kind, c.author_name, c.body, c.created_at, c.time_in, c.seen,
      v.id AS version_id, v.position, a.id AS asset_id, a.name AS asset_name, p.id AS project_id, p.name AS project_name,
      rp.id AS avatar_id, rp.updated_at AS avatar_at
    FROM comments c JOIN versions v ON v.id = c.version_id JOIN assets a ON a.id = v.asset_id JOIN projects p ON p.id = a.project_id
      LEFT JOIN reviewer_profiles rp ON rp.key_hash = c.author_key AND rp.avatar IS NOT NULL
    WHERE c.is_owner = 0 AND p.deleted_at IS NULL
    ORDER BY c.created_at DESC LIMIT 12`);
  const uploads = q.all(`
    SELECT v.id, v.position, v.kind, v.size, v.created_at, v.thumb IS NOT NULL AS has_thumb,
      a.id AS asset_id, a.name AS asset_name, a.status, p.id AS project_id, p.name AS project_name
    FROM versions v JOIN assets a ON a.id = v.asset_id JOIN projects p ON p.id = a.project_id
    WHERE v.position = (SELECT MAX(position) FROM versions WHERE asset_id = v.asset_id) AND p.deleted_at IS NULL
    ORDER BY v.created_at DESC LIMIT 8`);
  const now = Date.now();
  const links = q.get(`SELECT COUNT(*) AS n, COALESCE(SUM(s.views), 0) AS views FROM shares s JOIN projects p ON p.id = s.project_id
    WHERE s.disabled = 0 AND (s.expires_at IS NULL OR s.expires_at > ?) AND p.deleted_at IS NULL`, now);
  res.json({
    ownerName: ownerName(),
    statusCounts,
    unseen: q.get(`SELECT COUNT(*) AS n FROM comments c JOIN versions v ON v.id = c.version_id JOIN assets a ON a.id = v.asset_id JOIN projects p ON p.id = a.project_id
      WHERE c.seen = 0 AND c.is_owner = 0 AND p.deleted_at IS NULL`).n,
    activeLinks: links.n,
    linkViews: links.views,
    comments: comments.map((c) => ({
      id: c.id, kind: c.kind, author: c.author_name, authorAvatar: reviewerAvatarUrl(c.avatar_id, c.avatar_at), body: String(c.body).slice(0, 280), createdAt: c.created_at, timeIn: c.time_in, seen: !!c.seen,
      versionId: c.version_id, version: c.position, assetId: c.asset_id, assetName: c.asset_name, projectId: c.project_id, projectName: c.project_name,
    })),
    uploads: uploads.map((u) => ({
      versionId: u.id, version: u.position, kind: u.kind, size: u.size, createdAt: u.created_at, status: u.status,
      thumb: u.has_thumb ? signedUrl('thumb', u.id) : null,
      assetId: u.asset_id, assetName: u.asset_name, projectId: u.project_id, projectName: u.project_name,
    })),
    storage: storageSummary(),
  });
});

// The auto-delete reminder is on the owner's screen: from now on the countdown is real.
owner.post('/cleanup/seen', (req, res) => {
  const ids = Array.isArray(req.body.projectIds) ? req.body.projectIds.slice(0, 500).map(String) : [];
  markReminderSeen(ids);
  res.json({ ok: true });
});

owner.post('/projects/:id/keep', (req, res) => {
  const p = getProject(req.params.id);
  touchProject(p.id);
  res.json({ ok: true });
});

owner.post('/projects', (req, res) => {
  const t = Date.now();
  const id = newId();
  q.run('INSERT INTO projects(id, name, created_at, updated_at, active_at) VALUES(?, ?, ?, ?, ?)', id, cleanName(req.body.name, 'Untitled project'), t, t, t);
  res.json({ id });
});

owner.patch('/projects/:id', async (req, res) => {
  const p = getProject(req.params.id);
  if (req.body.name !== undefined) {
    const name = cleanName(req.body.name, p.name);
    q.run('UPDATE projects SET name = ? WHERE id = ?', name, p.id);
    touchProject(p.id);
    if (p.storage_folder_id) await storage.renameFolder(p.storage_folder_id, name);
  }
  if (req.body.keepForever !== undefined) {
    q.run('UPDATE projects SET keep_forever = ?, warned_at = NULL WHERE id = ?', !!req.body.keepForever, p.id);
    // Turning protection off shouldn't make an old project disappear straight away.
    if (!req.body.keepForever) touchProject(p.id);
  }
  res.json({ ok: true });
});

// Deleting goes to Recently deleted first; see lifecycle.js.
owner.delete('/projects/:id', async (req, res) => {
  const p = getProject(req.params.id);
  await moveToTrash(p.id, 'owner');
  res.json({ ok: true });
});

// ---------------- recently deleted ----------------
owner.get('/trash', (req, res) => {
  res.json({ projects: trashList(), restoreDays: RESTORE_DAYS });
});

owner.post('/trash/:id/restore', async (req, res) => {
  await restoreFromTrash(req.params.id);
  res.json({ ok: true });
});

owner.delete('/trash/:id', async (req, res) => {
  await deleteForever(req.params.id);
  res.json({ ok: true });
});

owner.get('/projects/:id/contents', (req, res) => {
  const p = getProject(req.params.id);
  const folderId = req.query.folder || null;
  if (folderId) {
    const f = getFolder(folderId);
    if (f.project_id !== p.id) throw httpError(404, 'Folder not found');
  }
  res.json({
    project: { id: p.id, name: p.name },
    folderId,
    path: folderChain(folderId),
    folders: listFolders(p.id, folderId),
    assets: listAssets(p.id, folderId),
  });
});

owner.get('/projects/:id/folders', (req, res) => {
  const p = getProject(req.params.id);
  res.json({ folders: q.all('SELECT id, name, parent_id AS parentId FROM folders WHERE project_id = ? ORDER BY name COLLATE NOCASE', p.id) });
});

// ---------------- folders ----------------
owner.post('/folders', (req, res) => {
  const p = getProject(req.body.projectId);
  const parentId = req.body.parentId || null;
  if (parentId && getFolder(parentId).project_id !== p.id) throw httpError(400, 'Parent folder is in another project');
  const id = newId();
  q.run('INSERT INTO folders(id, project_id, parent_id, name, created_at) VALUES(?, ?, ?, ?, ?)', id, p.id, parentId, cleanName(req.body.name, 'New folder'), Date.now());
  touchProject(p.id);
  res.json({ id });
});

// Recreate a folder tree from the computer (folder upload). Each path is a list of
// folder names below parentId; folders that already exist with the same name are reused.
// Returns { folders: { "A/B": id, ... } }.
owner.post('/folders/tree', (req, res) => {
  const p = getProject(req.body.projectId);
  const rootId = req.body.parentId || null;
  if (rootId && getFolder(rootId).project_id !== p.id) throw httpError(400, 'Parent folder is in another project');
  const paths = Array.isArray(req.body.paths) ? req.body.paths.slice(0, 2000) : [];
  const out = {};
  tx(() => {
    for (const raw of paths) {
      if (!Array.isArray(raw) || !raw.length || raw.length > 20) continue;
      let parentId = rootId;
      const names = [];
      for (const part of raw) {
        const name = cleanName(String(part), '').slice(0, 200);
        if (!name) break;
        names.push(name);
        const key = names.join('/');
        if (out[key]) {
          parentId = out[key];
          continue;
        }
        const existing = q.get(
          'SELECT id FROM folders WHERE project_id = ? AND parent_id IS ? AND name = ? ORDER BY created_at LIMIT 1',
          p.id, parentId, name
        );
        const id = existing?.id || newId();
        if (!existing) q.run('INSERT INTO folders(id, project_id, parent_id, name, created_at) VALUES(?, ?, ?, ?, ?)', id, p.id, parentId, name, Date.now());
        out[key] = parentId = id;
      }
    }
  });
  res.json({ folders: out });
});

owner.patch('/folders/:id', (req, res) => {
  const f = getFolder(req.params.id);
  if (req.body.name !== undefined) q.run('UPDATE folders SET name = ? WHERE id = ?', cleanName(req.body.name, f.name), f.id);
  if (req.body.parentId !== undefined) {
    const parentId = req.body.parentId || null;
    if (parentId) {
      if (descendantFolderIds(f.id).includes(parentId)) throw httpError(400, "A folder can't go inside itself");
      if (getFolder(parentId).project_id !== f.project_id) throw httpError(400, 'Folder is in another project');
    }
    q.run('UPDATE folders SET parent_id = ? WHERE id = ?', parentId, f.id);
  }
  res.json({ ok: true });
});

owner.delete('/folders/:id', (req, res) => {
  const f = getFolder(req.params.id);
  const ids = descendantFolderIds(f.id);
  const files = q
    .all(`SELECT v.storage_file_id AS f FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.folder_id IN (${ids.map(() => '?').join(',')})`, ...ids)
    .map((r) => r.f);
  q.run('DELETE FROM folders WHERE id = ?', f.id);
  removeFilesLater(files);
  res.json({ ok: true });
});

// ---------------- assets & versions ----------------
owner.get('/assets/:id', (req, res) => {
  const a = getAsset(req.params.id);
  const p = getProject(a.project_id);
  res.json({
    asset: assetCardById(a.id),
    project: { id: p.id, name: p.name },
    path: folderChain(a.folder_id),
    versions: versionList(a.id, { download: true }),
  });
});

owner.patch('/assets/:id', (req, res) => {
  const a = getAsset(req.params.id);
  const b = req.body;
  tx(() => {
    if (b.name !== undefined) q.run('UPDATE assets SET name = ? WHERE id = ?', cleanName(b.name, a.name), a.id);
    if (b.status !== undefined) {
      if (!STATUSES.includes(b.status)) throw httpError(400, 'Unknown status');
      q.run('UPDATE assets SET status = ? WHERE id = ?', b.status, a.id);
    }
    if (b.folderId !== undefined) {
      const fid = b.folderId || null;
      if (fid && getFolder(fid).project_id !== a.project_id) throw httpError(400, 'Folder is in another project');
      q.run('UPDATE assets SET folder_id = ? WHERE id = ?', fid, a.id);
    }
    touchAsset(a.id);
  });
  res.json({ asset: assetCardById(a.id) });
});

owner.delete('/assets/:id', (req, res) => {
  const a = getAsset(req.params.id);
  const files = q.all('SELECT storage_file_id AS f FROM versions WHERE asset_id = ?', a.id).map((r) => r.f);
  q.run('DELETE FROM assets WHERE id = ?', a.id);
  removeFilesLater(files);
  res.json({ ok: true });
});

// Drop one asset onto another: its versions go on top of the target's stack.
owner.post('/assets/:id/stack', (req, res) => {
  const target = getAsset(req.params.id);
  const source = getAsset(req.body.sourceId);
  if (source.id === target.id) throw httpError(400, "Can't stack an asset onto itself");
  if (source.project_id !== target.project_id) throw httpError(400, 'Assets are in different projects');
  tx(() => {
    const base = q.get('SELECT COALESCE(MAX(position), 0) AS n FROM versions WHERE asset_id = ?', target.id).n;
    q.all('SELECT id FROM versions WHERE asset_id = ? ORDER BY position', source.id).forEach((v, i) =>
      q.run('UPDATE versions SET asset_id = ?, position = ? WHERE id = ?', target.id, base + i + 1, v.id)
    );
    q.run("UPDATE shares SET target_id = ? WHERE scope = 'asset' AND target_id = ?", target.id, source.id);
    // Links made from selected files keep the stack in place of the file stacked onto it.
    q.run('INSERT OR IGNORE INTO share_assets(share_id, asset_id, position) SELECT share_id, ?, position FROM share_assets WHERE asset_id = ?', target.id, source.id);
    // Like Frame.io, the stack takes the name of its newest version.
    q.run(
      "UPDATE assets SET name = ?, status = CASE WHEN status IN ('approved', 'changes') THEN 'needs_review' ELSE status END WHERE id = ?",
      source.name, target.id
    );
    q.run('DELETE FROM assets WHERE id = ?', source.id);
    touchAsset(target.id);
  });
  res.json({ asset: assetCardById(target.id) });
});

owner.post('/assets/:id/order', (req, res) => {
  const a = getAsset(req.params.id);
  const ids = Array.isArray(req.body.versionIds) ? req.body.versionIds : [];
  const have = q.all('SELECT id FROM versions WHERE asset_id = ?', a.id).map((r) => r.id);
  if (ids.length !== have.length || !have.every((id) => ids.includes(id))) throw httpError(400, 'Version list does not match this stack');
  tx(() => ids.forEach((id, i) => q.run('UPDATE versions SET position = ? WHERE id = ?', i + 1, id)));
  res.json({ versions: versionList(a.id, { download: true }) });
});

owner.post('/versions/:id/unstack', (req, res) => {
  const v = getVersion(req.params.id);
  const a = getAsset(v.asset_id);
  const count = q.get('SELECT COUNT(*) AS n FROM versions WHERE asset_id = ?', a.id).n;
  if (count < 2) throw httpError(400, 'This asset has only one version');
  const id = newId();
  tx(() => {
    const t = Date.now();
    q.run('INSERT INTO assets(id, project_id, folder_id, name, status, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)', id, a.project_id, a.folder_id, baseName(v.file_name), 'none', t, t);
    q.run('UPDATE versions SET asset_id = ?, position = 1 WHERE id = ?', id, v.id);
    renumber(a.id);
    touchAsset(a.id);
  });
  res.json({ assetId: id });
});

owner.patch('/versions/:id', (req, res) => {
  const v = getVersion(req.params.id);
  if (req.body.note !== undefined) q.run('UPDATE versions SET note = ? WHERE id = ?', String(req.body.note || '').trim().slice(0, 4000) || null, v.id);
  if (req.body.fps !== undefined) {
    const fps = Number(req.body.fps);
    if (!(fps > 1 && fps < 1000)) throw httpError(400, 'Invalid frame rate');
    q.run('UPDATE versions SET fps = ? WHERE id = ?', fps, v.id);
  }
  res.json({ ok: true });
});

owner.delete('/versions/:id', (req, res) => {
  const v = getVersion(req.params.id);
  let assetDeleted = false;
  tx(() => {
    q.run('DELETE FROM versions WHERE id = ?', v.id);
    const left = q.get('SELECT COUNT(*) AS n FROM versions WHERE asset_id = ?', v.asset_id).n;
    if (left === 0) {
      q.run('DELETE FROM assets WHERE id = ?', v.asset_id);
      assetDeleted = true;
    } else renumber(v.asset_id);
  });
  removeFilesLater([v.storage_file_id]);
  res.json({ ok: true, assetDeleted });
});

// ---------------- comments ----------------
owner.get('/versions/:id/comments', (req, res) => {
  const v = getVersion(req.params.id);
  res.json({ comments: commentList(v.id, { forOwner: true }) });
});

owner.post('/versions/:id/seen', (req, res) => {
  const v = getVersion(req.params.id);
  q.run('UPDATE comments SET seen = 1 WHERE version_id = ? AND seen = 0', v.id);
  res.json({ ok: true });
});

owner.post('/versions/:id/comments', (req, res) => {
  const v = getVersion(req.params.id);
  const parentId = req.body.parentId || null;
  if (parentId) {
    const parent = getComment(parentId);
    if (parent.version_id !== v.id || parent.parent_id) throw httpError(400, 'Invalid reply');
  }
  const c = cleanCommentInput(req.body, v, { isReply: !!parentId });
  const t = Date.now();
  const id = newId();
  q.run(
    `INSERT INTO comments(id, version_id, parent_id, kind, author_name, is_owner, body, time_in, time_out, annotation, area, seen, created_at, updated_at)
     VALUES(?, ?, ?, 'comment', ?, 1, ?, ?, ?, ?, ?, 1, ?, ?)`,
    id, v.id, parentId, ownerName(), c.body, c.timeIn, c.timeOut, c.annotation ? JSON.stringify(c.annotation) : null, c.area ? JSON.stringify(c.area) : null, t, t
  );
  touchAsset(v.asset_id);
  res.json({ id });
});

owner.patch('/comments/:id', (req, res) => {
  const c = getComment(req.params.id);
  if (req.body.completed !== undefined) q.run('UPDATE comments SET completed = ? WHERE id = ?', !!req.body.completed, c.id);
  if (req.body.body !== undefined) {
    if (!c.is_owner) throw httpError(403, "You can only edit your own comments");
    const body = String(req.body.body).trim().slice(0, 5000);
    if (!body) throw httpError(400, 'Comment is empty');
    q.run('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?', body, Date.now(), c.id);
  }
  res.json({ ok: true });
});

owner.post('/comments/:id/like', (req, res) => {
  const c = getComment(req.params.id);
  if (c.kind !== 'comment') throw httpError(400, 'Only comments can be liked');
  res.json({ liked: toggleLike(c.id, 'owner', ownerName()) });
});

owner.delete('/comments/:id', (req, res) => {
  const c = getComment(req.params.id);
  q.run('DELETE FROM comments WHERE id = ?', c.id);
  res.json({ ok: true });
});

owner.get('/versions/:id/export', (req, res) => {
  const v = getVersion(req.params.id);
  const a = getAsset(v.asset_id);
  const { filename, type, body } = exportComments(v, a, String(req.query.format || 'csv'), String(req.query.start || ''));
  res.set('Content-Type', type);
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(body);
});

// ---------------- review links ----------------
function shareOut(s) {
  let targetName = null;
  if (s.scope === 'folder') targetName = q.get('SELECT name FROM folders WHERE id = ?', s.target_id)?.name;
  if (s.scope === 'asset') targetName = q.get('SELECT name FROM assets WHERE id = ?', s.target_id)?.name;
  if (s.scope === 'assets') {
    const n = q.get('SELECT COUNT(*) AS n FROM share_assets WHERE share_id = ?', s.id).n;
    targetName = `${n} selected ${n === 1 ? 'file' : 'files'}`;
  }
  return {
    id: s.id,
    url: `${config.publicUrl}/r/${s.token}`,
    projectId: s.project_id,
    scope: s.scope,
    targetId: s.target_id,
    targetName,
    name: s.name,
    hasPassword: !!s.password_hash,
    expiresAt: s.expires_at,
    allowDownload: !!s.allow_download,
    allowComments: !!s.allow_comments,
    allowApprove: !!s.allow_approve,
    showVersions: !!s.show_versions,
    watermark: !!s.watermark,
    watermarkText: s.watermark_text || '',
    disabled: !!s.disabled,
    views: s.views,
    lastViewedAt: s.last_viewed_at,
    createdAt: s.created_at,
  };
}

owner.get('/shares', (req, res) => {
  const rows = req.query.projectId
    ? q.all('SELECT * FROM shares WHERE project_id = ? ORDER BY created_at DESC', req.query.projectId)
    : q.all('SELECT * FROM shares ORDER BY created_at DESC');
  res.json({ shares: rows.map(shareOut) });
});

function shareFields(b, existing) {
  const out = {};
  if (b.name !== undefined) out.name = cleanName(b.name, 'Review link');
  if (b.password !== undefined) out.password_hash = b.password ? hashPassword(b.password) : null;
  if (b.expiresAt !== undefined) out.expires_at = b.expiresAt ? Number(b.expiresAt) : null;
  for (const [k, col] of [['allowDownload', 'allow_download'], ['allowComments', 'allow_comments'], ['allowApprove', 'allow_approve'], ['showVersions', 'show_versions'], ['watermark', 'watermark'], ['disabled', 'disabled']]) {
    if (b[k] !== undefined) out[col] = b[k] ? 1 : 0;
  }
  if (b.watermarkText !== undefined) out.watermark_text = cleanName(b.watermarkText, '').slice(0, 80) || null;
  return { ...existing, ...out };
}

owner.post('/shares', (req, res) => {
  const b = req.body;
  const p = getProject(b.projectId);
  const scope = b.scope || 'project';
  let targetId = null;
  let assetIds = null;
  if (scope === 'assets') {
    assetIds = [...new Set(Array.isArray(b.assetIds) ? b.assetIds.map(String) : [])];
    if (!assetIds.length) throw httpError(400, 'Choose at least one file');
    if (assetIds.length > 500) throw httpError(400, 'A review link can hold up to 500 files');
    for (const id of assetIds) if (getAsset(id).project_id !== p.id) throw httpError(400, 'Every file must be in this project');
  } else if (scope === 'folder') {
    targetId = b.targetId;
    if (getFolder(targetId).project_id !== p.id) throw httpError(400, 'Folder is in another project');
  } else if (scope === 'asset') {
    targetId = b.targetId;
    if (getAsset(targetId).project_id !== p.id) throw httpError(400, 'Asset is in another project');
  } else if (scope !== 'project') throw httpError(400, 'Unknown share scope');
  const f = shareFields(b, { name: 'Review link', password_hash: null, expires_at: null, allow_download: 1, allow_comments: 1, allow_approve: 1, show_versions: 1, watermark: 0, watermark_text: null, disabled: 0 });
  const id = newId();
  tx(() => {
    q.run(
      `INSERT INTO shares(id, token, project_id, scope, target_id, name, password_hash, expires_at, allow_download, allow_comments, allow_approve, show_versions, watermark, watermark_text, disabled, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, newId(18), p.id, scope, targetId, f.name, f.password_hash, f.expires_at, f.allow_download, f.allow_comments, f.allow_approve, f.show_versions, f.watermark, f.watermark_text, f.disabled, Date.now()
    );
    assetIds?.forEach((aid, i) => q.run('INSERT INTO share_assets(share_id, asset_id, position) VALUES(?, ?, ?)', id, aid, i));
  });
  touchProject(p.id);
  res.json({ share: shareOut(q.get('SELECT * FROM shares WHERE id = ?', id)) });
});

owner.patch('/shares/:id', (req, res) => {
  const s = q.get('SELECT * FROM shares WHERE id = ?', req.params.id);
  if (!s) throw httpError(404, 'Review link not found');
  const f = shareFields(req.body, s);
  q.run(
    'UPDATE shares SET name = ?, password_hash = ?, expires_at = ?, allow_download = ?, allow_comments = ?, allow_approve = ?, show_versions = ?, watermark = ?, watermark_text = ?, disabled = ? WHERE id = ?',
    f.name, f.password_hash, f.expires_at, f.allow_download, f.allow_comments, f.allow_approve, f.show_versions, f.watermark, f.watermark_text, f.disabled, s.id
  );
  res.json({ share: shareOut(q.get('SELECT * FROM shares WHERE id = ?', s.id)) });
});

owner.delete('/shares/:id', (req, res) => {
  q.run('DELETE FROM shares WHERE id = ?', req.params.id);
  res.json({ ok: true });
});

// ---------------- settings ----------------
owner.get('/settings', async (req, res) => {
  let account = null;
  let accountError = null;
  try {
    account = await storage.accountInfo();
  } catch (e) {
    accountError = e.message;
  }
  const root = getSetting('drive_root_folder_id');
  res.json({
    mode: config.storage,
    ownerEmail: getSetting('owner_email') || req.owner.email || null,
    ownerName: ownerName(),
    storageLimitGb: Math.round((storageLimit() / GB) * 100) / 100,
    storage: storageSummary(),
    account,
    accountError,
    driveFolderUrl: config.storage === 'drive' && root ? `https://drive.google.com/drive/folders/${root}` : null,
    autoDelete: { ...autoDeleteSettings(), choices: AUTO_DELETE_CHOICES, noticeDays: NOTICE_DAYS, restoreDays: RESTORE_DAYS },
  });
});

owner.patch('/settings', (req, res) => {
  const b = req.body;
  if (b.storageLimitGb !== undefined) {
    const gb = Number(b.storageLimitGb);
    if (!(gb > 0 && gb < 1e6)) throw httpError(400, 'Storage limit must be a positive number of GB');
    setSetting('storage_limit_bytes', Math.round(gb * GB));
  }
  if (b.ownerName !== undefined) setSetting('owner_name', cleanName(b.ownerName, 'Owner').slice(0, 80));
  if (b.autoDeleteEnabled !== undefined) {
    const was = autoDeleteSettings().enabled;
    setSetting('auto_delete_enabled', b.autoDeleteEnabled ? '1' : '0');
    // Reminders seen before auto-delete was switched off don't carry over: switching it
    // back on always gives a fresh notice period.
    if (!was && b.autoDeleteEnabled) q.run('UPDATE projects SET warned_at = NULL');
  }
  if (b.autoDeleteDays !== undefined) {
    const days = Number(b.autoDeleteDays);
    if (!AUTO_DELETE_CHOICES.includes(days)) throw httpError(400, `Choose one of: ${AUTO_DELETE_CHOICES.join(', ')} days`);
    if (days !== autoDeleteSettings().days) q.run('UPDATE projects SET warned_at = NULL');
    setSetting('auto_delete_days', days);
  }
  res.json({ ok: true });
});

// ---------------- profile ----------------
const profileOut = (req) => ({
  name: ownerName(),
  title: getSetting('owner_title') || '',
  email: getSetting('owner_email') || req.owner.email || null,
  avatar: ownerAvatarUrl(),
  hasGooglePhoto: !!getSetting('owner_google_picture'),
});
owner.get('/profile', (req, res) => res.json(profileOut(req)));
owner.patch('/profile', (req, res) => {
  if (req.body.name !== undefined) setSetting('owner_name', cleanName(req.body.name, 'Owner').slice(0, 80));
  if (req.body.title !== undefined) setSetting('owner_title', cleanName(req.body.title, '').slice(0, 80) || null);
  res.json(profileOut(req));
});
owner.put('/profile/avatar', (req, res) => {
  setOwnerAvatar(decodeAvatar(req.body.image));
  res.json(profileOut(req));
});
owner.post('/profile/avatar/google', async (req, res) => {
  await useGooglePhoto();
  res.json(profileOut(req));
});
owner.delete('/profile/avatar', (req, res) => {
  setOwnerAvatar(null);
  res.json(profileOut(req));
});

// ---------------- layout & appearance (saved so they follow you to other browsers) ----------------
owner.put('/prefs', (req, res) => {
  const p = req.body;
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw httpError(400, 'Invalid preferences');
  const json = JSON.stringify(p);
  if (json.length > 8000) throw httpError(413, 'Preferences are too large');
  setSetting('ui_prefs', json);
  res.json({ ok: true });
});

// ---------------- notifications ----------------
owner.get('/notifications', (req, res) => res.json(listNotifications({ limit: Number(req.query.limit) || 50 })));
owner.post('/notifications/read', (req, res) => {
  markRead({ ids: req.body.ids, all: req.body.all === true });
  res.json({ unread: unreadCount() });
});
owner.get('/notifications/settings', (req, res) => res.json({ prefs: notifyPrefs(), email: emailStatus() }));
owner.patch('/notifications/settings', (req, res) => res.json({ prefs: setNotifyPrefs(req.body || {}), email: emailStatus() }));
owner.post('/notifications/test-email', async (req, res) => {
  const to = await sendTestEmail();
  res.json({ to });
});
