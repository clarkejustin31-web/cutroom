// Routes for clients who open a review link. No account needed.
import crypto from 'node:crypto';
import express from 'express';
import { q, getSetting } from '../db.js';
import { shareUnlocked, unlockShare, verifyPassword, rateLimit, ownerFromReq } from '../auth.js';
import { notify, notifyView } from '../notify.js';
import { decodeAvatar, setReviewerAvatar, reviewerProfile, reviewerAvatarUrl, ownerAvatarUrl } from '../avatars.js';
import { httpError, newId, cleanName } from '../util.js';
import {
  getProject, getFolder, getAsset, getVersion, getComment, folderChain, listAssets, listFolders,
  versionList, commentList, cleanCommentInput, latestVersionId, assetCardById, touchAsset, touchProject, toggleLike,
} from '../model.js';

export const review = express.Router({ mergeParams: true });

function loadShare(req, res, next) {
  const s = q.get('SELECT s.* FROM shares s JOIN projects p ON p.id = s.project_id WHERE s.token = ? AND p.deleted_at IS NULL', req.params.token);
  if (!s || s.disabled) return next(httpError(404, 'This review link is no longer available.'));
  if (s.expires_at && s.expires_at < Date.now()) return next(httpError(410, 'This review link has expired.'));
  req.share = s;
  next();
}
function requireUnlocked(req, res, next) {
  if (!shareUnlocked(req, req.share)) return next(httpError(401, 'Password required', { needPassword: true }));
  next();
}

const reviewerHash = (req) => {
  const k = String(req.headers['x-reviewer-key'] || '');
  return k.length >= 16 ? crypto.createHash('sha256').update(k).digest('base64url') : null;
};
// The name a reviewer typed, sent URI-encoded because headers can't carry other scripts.
const headerName = (req) => {
  try {
    return cleanName(decodeURIComponent(String(req.headers['x-reviewer-name'] || '')), '').slice(0, 80) || null;
  } catch {
    return null;
  }
};

function folderInScope(share, folderId) {
  if (share.scope === 'project') return true;
  if (share.scope !== 'folder') return false;
  for (let id = folderId, i = 0; id && i < 100; i++) {
    if (id === share.target_id) return true;
    id = q.get('SELECT parent_id FROM folders WHERE id = ?', id)?.parent_id;
  }
  return false;
}
function assetInScope(share, asset) {
  if (asset.project_id !== share.project_id) return false;
  if (share.scope === 'project') return true;
  if (share.scope === 'asset') return asset.id === share.target_id;
  if (share.scope === 'assets') return !!q.get('SELECT 1 FROM share_assets WHERE share_id = ? AND asset_id = ?', share.id, asset.id);
  if (share.scope !== 'folder') return false;
  return !!asset.folder_id && folderInScope(share, asset.folder_id);
}
// A link made from selected files: just those files, flat, in the order they were chosen.
const selectedAssetIds = (share) =>
  q.all('SELECT asset_id FROM share_assets WHERE share_id = ? ORDER BY position', share.id).map((r) => r.asset_id);
function scopedAsset(share, id) {
  const a = getAsset(id);
  if (!assetInScope(share, a)) throw httpError(404, 'Asset not found');
  return a;
}
// Versions a reviewer may see: all of them, or only the newest if the link hides older versions.
function scopedVersion(share, id) {
  const v = getVersion(id);
  scopedAsset(share, v.asset_id);
  if (!share.show_versions && latestVersionId(v.asset_id) !== v.id) throw httpError(404, 'Version not found');
  return v;
}

// Hide older versions (and unread badges) from reviewers when the link shows only the latest.
function reviewCard(s, a) {
  if (!a) return a;
  const out = { ...a, unseenCount: 0 };
  return s.show_versions ? out : { ...out, versionCount: 1, current: { ...a.current, number: 1 } };
}

function shareInfo(s, unlocked, req) {
  // A locked link reveals nothing about what is behind it.
  if (s.password_hash && !unlocked) {
    return { name: '', title: 'Protected review', projectName: 'Protected review', scope: s.scope, needPassword: true };
  }
  const p = getProject(s.project_id);
  let title = p.name;
  if (s.scope === 'folder') title = q.get('SELECT name FROM folders WHERE id = ?', s.target_id)?.name || title;
  if (s.scope === 'asset') title = q.get('SELECT name FROM assets WHERE id = ?', s.target_id)?.name || title;
  return {
    name: s.name,
    title,
    projectName: p.name,
    scope: s.scope,
    rootFolderId: s.scope === 'folder' ? s.target_id : null,
    assetId: s.scope === 'asset' ? s.target_id : null,
    fileCount: s.scope === 'assets' ? selectedAssetIds(s).length : null,
    allowDownload: !!s.allow_download,
    allowComments: !!s.allow_comments,
    allowApprove: !!s.allow_approve,
    showVersions: !!s.show_versions,
    // Who shared it, for the "… uploaded 1d ago" line above a version's note.
    owner: { name: getSetting('owner_name') || 'Owner', avatar: ownerAvatarUrl() },
    // Drawn over the picture so a screen recording shows who watched it, when and from where.
    watermark: s.watermark ? { text: s.watermark_text || `Property of ${p.name}`, ip: req?.ip ? String(req.ip).replace(/^::ffff:/, '') : null } : null,
    needPassword: !!s.password_hash && !unlocked,
  };
}

review.use(loadShare);

review.get('/', (req, res) => {
  const unlocked = shareUnlocked(req, req.share);
  // The owner checking their own link is not a client visit.
  if (unlocked && !ownerFromReq(req)) {
    q.run('UPDATE shares SET views = views + 1, last_viewed_at = ? WHERE id = ?', Date.now(), req.share.id);
    touchProject(req.share.project_id); // a client still watching means the project is still in use
    notifyView(req.share, reviewerHash(req), headerName(req));
  }
  res.json({ share: shareInfo(req.share, unlocked, req) });
});

review.post('/unlock', async (req, res) => {
  rateLimit(`unlock:${req.share.id}:${req.ip}`);
  rateLimit(`unlock:${req.share.id}`, 60); // all guesses on this link, from anywhere
  if (!(await verifyPassword(String(req.body.password || ''), req.share.password_hash))) throw httpError(403, 'Wrong password');
  unlockShare(res, req.share);
  res.json({ share: shareInfo(req.share, true, req) });
});

review.use(requireUnlocked);

// A reviewer's optional photo. It belongs to the private key in their browser, so it
// follows them across links in that browser and shows next to their comments.
review.get('/me', (req, res) => {
  const key = reviewerHash(req);
  const p = reviewerProfile(key);
  res.json({ avatar: p ? reviewerAvatarUrl(p.id, p.updated_at) : null });
});
review.put('/me/avatar', (req, res) => {
  const key = reviewerHash(req);
  if (!key) throw httpError(400, 'Missing reviewer key');
  rateLimit(`ravatar:${req.ip}`, 20, 10 * 60 * 1000);
  setReviewerAvatar(key, decodeAvatar(req.body.image));
  const p = reviewerProfile(key);
  res.json({ avatar: reviewerAvatarUrl(p.id, p.updated_at) });
});
review.delete('/me/avatar', (req, res) => {
  const key = reviewerHash(req);
  if (key) setReviewerAvatar(key, null);
  res.json({ avatar: null });
});

review.get('/contents', (req, res) => {
  const s = req.share;
  if (s.scope === 'asset') {
    return res.json({ path: [], folders: [], assets: [reviewCard(s, assetCardById(s.target_id))].filter(Boolean) });
  }
  if (s.scope === 'assets') {
    return res.json({ path: [], folders: [], assets: selectedAssetIds(s).map((id) => reviewCard(s, assetCardById(id))).filter(Boolean) });
  }
  const folderId = req.query.folder || (s.scope === 'folder' ? s.target_id : null);
  if (folderId) {
    const f = getFolder(folderId);
    if (f.project_id !== s.project_id || !folderInScope(s, folderId)) throw httpError(404, 'Folder not found');
  }
  let path = folderChain(folderId);
  if (s.scope === 'folder') path = path.slice(path.findIndex((f) => f.id === s.target_id));
  const assets = listAssets(s.project_id, folderId).map((a) => reviewCard(s, a));
  res.json({ path, folders: listFolders(s.project_id, folderId), assets });
});

review.get('/assets/:id', (req, res) => {
  const s = req.share;
  const a = scopedAsset(s, req.params.id);
  let versions = versionList(a.id, { download: !!s.allow_download, share: s.id });
  if (!s.show_versions) versions = versions.slice(-1).map((v) => ({ ...v, number: 1 }));
  let path = folderChain(a.folder_id);
  if (s.scope === 'folder') path = path.slice(path.findIndex((f) => f.id === s.target_id));
  if (s.scope === 'asset' || s.scope === 'assets') path = [];
  res.json({ asset: reviewCard(s, assetCardById(a.id)), versions, path });
});

review.get('/versions/:vid/comments', (req, res) => {
  const v = scopedVersion(req.share, req.params.vid);
  res.json({ comments: commentList(v.id, { reviewerHash: reviewerHash(req) }) });
});

function reviewer(req) {
  const name = cleanName(req.body.authorName, '').slice(0, 80);
  if (!name) throw httpError(400, 'Please enter your name first');
  const email = String(req.body.authorEmail || '').trim().slice(0, 200) || null;
  const key = reviewerHash(req);
  if (!key) throw httpError(400, 'Missing reviewer key');
  return { name, email, key };
}

review.post('/versions/:vid/comments', (req, res) => {
  const s = req.share;
  if (!s.allow_comments) throw httpError(403, 'Comments are turned off for this link');
  const v = scopedVersion(s, req.params.vid);
  const who = reviewer(req);
  rateLimit(`comment:${s.id}:${req.ip}`, 30, 60 * 1000);
  const n = q.get('SELECT COUNT(*) AS n FROM comments WHERE version_id = ? AND share_id = ?', v.id, s.id).n;
  if (n >= 1000) throw httpError(429, 'This version has reached the comment limit for this link');
  const parentId = req.body.parentId || null;
  if (parentId) {
    const parent = getComment(parentId);
    if (parent.version_id !== v.id || parent.parent_id) throw httpError(400, 'Invalid reply');
  }
  const c = cleanCommentInput(req.body, v, { isReply: !!parentId });
  const t = Date.now();
  const id = newId();
  q.run(
    `INSERT INTO comments(id, version_id, parent_id, kind, author_name, author_email, author_key, is_owner, share_id, body, time_in, time_out, annotation, area, created_at, updated_at)
     VALUES(?, ?, ?, 'comment', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, v.id, parentId, who.name, who.email, who.key, s.id, c.body, c.timeIn, c.timeOut, c.annotation ? JSON.stringify(c.annotation) : null, c.area ? JSON.stringify(c.area) : null, t, t
  );
  touchAsset(v.asset_id);
  const a = getAsset(v.asset_id);
  notify({ kind: parentId ? 'reply' : 'comment', actor: who.name, actorKey: who.key, projectId: a.project_id, assetId: a.id, versionId: v.id, commentId: id, shareId: s.id, body: c.body });
  res.json({ id });
});

// A thumbs-up from a reviewer. Needs the name they comment under, like a comment does.
review.post('/comments/:cid/like', (req, res) => {
  const c = getComment(req.params.cid);
  scopedVersion(req.share, c.version_id);
  if (c.kind !== 'comment') throw httpError(400, 'Only comments can be liked');
  const key = reviewerHash(req);
  if (!key) throw httpError(400, 'Missing reviewer key');
  rateLimit(`like:${req.share.id}:${req.ip}`, 120, 60 * 1000);
  res.json({ liked: toggleLike(c.id, key, headerName(req) || 'Guest') });
});

function ownComment(req) {
  const c = getComment(req.params.cid);
  scopedVersion(req.share, c.version_id);
  const key = reviewerHash(req);
  if (c.is_owner || !key || c.author_key !== key) throw httpError(403, 'You can only change your own comments');
  if (c.kind !== 'comment') throw httpError(403, 'Approvals and change requests are part of the record and cannot be edited');
  if (!req.share.allow_comments) throw httpError(403, 'Comments are turned off for this link');
  return c;
}

review.patch('/comments/:cid', (req, res) => {
  const c = ownComment(req);
  const body = String(req.body.body || '').trim().slice(0, 5000);
  if (!body) throw httpError(400, 'Comment is empty');
  q.run('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?', body, Date.now(), c.id);
  res.json({ ok: true });
});

review.delete('/comments/:cid', (req, res) => {
  const c = ownComment(req);
  // Deleting a comment would also delete everyone's replies to it.
  if (q.get('SELECT 1 FROM comments WHERE parent_id = ? LIMIT 1', c.id)) {
    throw httpError(409, 'This comment has replies, so it cannot be deleted. You can edit it instead.');
  }
  q.run('DELETE FROM comments WHERE id = ?', c.id);
  res.json({ ok: true });
});

const DECISIONS = { approved: 'approved this version', changes: 'requested changes' };
review.post('/assets/:id/status', (req, res) => {
  const s = req.share;
  if (!s.allow_approve) throw httpError(403, 'Approvals are turned off for this link');
  const a = scopedAsset(s, req.params.id);
  const status = req.body.status;
  if (!DECISIONS[status]) throw httpError(400, 'Unknown decision');
  const who = reviewer(req);
  const vid = latestVersionId(a.id);
  const t = Date.now();
  q.run('UPDATE assets SET status = ? WHERE id = ?', status, a.id);
  q.run(
    `INSERT INTO comments(id, version_id, kind, author_name, author_email, author_key, is_owner, share_id, body, created_at, updated_at)
     VALUES(?, ?, 'event', ?, ?, ?, 0, ?, ?, ?, ?)`,
    newId(), vid, who.name, who.email, who.key, s.id, DECISIONS[status], t, t
  );
  touchAsset(a.id);
  notify({ kind: status, actor: who.name, actorKey: who.key, projectId: a.project_id, assetId: a.id, versionId: vid, shareId: s.id });
  res.json({ status });
});
