import { config } from './config.js';
import { q, getSetting } from './db.js';
import { signedUrl } from './auth.js';
import { storage } from './storage/index.js';
import { GB, httpError } from './util.js';
import { ownerAvatarUrl, reviewerAvatarUrl } from './avatars.js';

export const STATUSES = ['none', 'in_progress', 'needs_review', 'changes', 'approved'];

// ---------- storage accounting ----------
export const storageLimit = () => Number(getSetting('storage_limit_bytes')) || config.storageLimitGb * GB;
// Projects in Recently deleted don't count: deleting a project frees its share of the allowance.
export const storageUsed = () =>
  q.get('SELECT COALESCE(SUM(v.size), 0) AS n FROM versions v JOIN assets a ON a.id = v.asset_id JOIN projects p ON p.id = a.project_id WHERE p.deleted_at IS NULL').n;
export const storageReserved = () =>
  q.get("SELECT COALESCE(SUM(size), 0) AS n FROM uploads WHERE status = 'pending' AND created_at > ?", Date.now() - 7 * 864e5).n;

export function storageSummary() {
  return { used: storageUsed(), reserved: storageReserved(), limit: storageLimit() };
}

// ---------- lookups ----------
const need = (row, what) => {
  if (!row) throw httpError(404, `${what} not found`);
  return row;
};
export const getProject = (id) => need(q.get('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL', id), 'Project');
export const getFolder = (id) => need(q.get('SELECT * FROM folders WHERE id = ?', id), 'Folder');
export const getAsset = (id) => need(q.get('SELECT * FROM assets WHERE id = ?', id), 'Asset');
export const getVersion = (id) =>
  need(q.get('SELECT id, asset_id, position, storage_file_id, file_name, mime, kind, size, duration, width, height, fps, playable, created_at, thumb IS NOT NULL AS has_thumb FROM versions WHERE id = ?', id), 'Version');
export const getComment = (id) => need(q.get('SELECT * FROM comments WHERE id = ?', id), 'Comment');

export function latestVersionId(assetId) {
  return q.get('SELECT id FROM versions WHERE asset_id = ? ORDER BY position DESC LIMIT 1', assetId)?.id;
}

export function folderChain(folderId) {
  const chain = [];
  let id = folderId;
  for (let i = 0; id && i < 100; i++) {
    const f = q.get('SELECT id, name, parent_id FROM folders WHERE id = ?', id);
    if (!f) break;
    chain.unshift({ id: f.id, name: f.name });
    id = f.parent_id;
  }
  return chain;
}

export function descendantFolderIds(folderId) {
  return q
    .all('WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id) SELECT id FROM sub', folderId)
    .map((r) => r.id);
}

// ---------- listings ----------
const ASSET_SELECT = `
SELECT a.*, v.id AS v_id, v.position AS v_pos, v.kind, v.duration, v.size AS v_size, v.width, v.height, v.mime,
  v.file_name, v.playable, v.filmstrip_frames, v.peaks, v.thumb IS NOT NULL AS has_thumb, v.filmstrip IS NOT NULL AS has_strip,
  (SELECT COUNT(*) FROM versions x WHERE x.asset_id = a.id) AS version_count,
  (SELECT COALESCE(SUM(x.size), 0) FROM versions x WHERE x.asset_id = a.id) AS total_size,
  (SELECT COUNT(*) FROM comments c WHERE c.version_id = v.id AND c.kind = 'comment') AS comment_count,
  (SELECT COUNT(*) FROM comments c JOIN versions x ON x.id = c.version_id WHERE x.asset_id = a.id AND c.seen = 0 AND c.is_owner = 0) AS unseen_count
FROM assets a
JOIN versions v ON v.asset_id = a.id AND v.position = (SELECT MAX(position) FROM versions WHERE asset_id = a.id)`;

export function listAssets(projectId, folderId) {
  return q.all(`${ASSET_SELECT} WHERE a.project_id = ? AND a.folder_id IS ? ORDER BY a.created_at DESC`, projectId, folderId ?? null).map(assetCard);
}
export function assetCardById(id) {
  const r = q.get(`${ASSET_SELECT} WHERE a.id = ?`, id);
  return r ? assetCard(r) : null;
}

export function assetCard(r) {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    folderId: r.folder_id,
    projectId: r.project_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    versionCount: r.version_count,
    totalSize: r.total_size,
    commentCount: r.comment_count,
    unseenCount: r.unseen_count,
    current: {
      id: r.v_id,
      number: r.v_pos,
      kind: r.kind,
      duration: r.duration,
      size: r.v_size,
      width: r.width,
      height: r.height,
      mime: r.mime,
      fileName: r.file_name,
      playable: !!r.playable,
      thumb: r.has_thumb ? signedUrl('thumb', r.v_id) : null,
      filmstrip: r.has_strip ? signedUrl('filmstrip', r.v_id) : null,
      filmstripFrames: r.filmstrip_frames || 0,
      peaks: r.peaks ? r.peaks.split(',').map(Number) : null,
    },
  };
}

// Up to three thumbnails for a folder card's mosaic: the newest files' current versions only,
// so a link that hides older versions never shows them here either.
const folderCoverIds = (folderId) =>
  q
    .all(
      `SELECT v.id FROM assets a JOIN versions v ON v.asset_id = a.id AND v.position = (SELECT MAX(position) FROM versions WHERE asset_id = a.id)
        WHERE a.folder_id = ? AND v.thumb IS NOT NULL ORDER BY a.updated_at DESC LIMIT 3`,
      folderId
    )
    .map((r) => r.id);

export function listFolders(projectId, parentId) {
  return q
    .all(
      `SELECT f.id, f.name, f.parent_id, f.created_at,
        (SELECT COUNT(*) FROM assets a WHERE a.folder_id = f.id) + (SELECT COUNT(*) FROM folders g WHERE g.parent_id = f.id) AS item_count
       FROM folders f WHERE f.project_id = ? AND f.parent_id IS ? ORDER BY f.name COLLATE NOCASE`,
      projectId,
      parentId ?? null
    )
    .map((f) => {
      const covers = folderCoverIds(f.id).map((id) => signedUrl('thumb', id));
      return { id: f.id, name: f.name, parentId: f.parent_id, itemCount: f.item_count, cover: covers[0] || null, covers };
    });
}

export function versionList(assetId, { download = false, share = null } = {}) {
  return q
    .all(
      `SELECT v.id, v.asset_id, v.position, v.file_name, v.mime, v.kind, v.size, v.duration, v.width, v.height, v.fps, v.playable, v.created_at, v.note,
        v.thumb IS NOT NULL AS has_thumb, v.filmstrip IS NOT NULL AS has_strip, v.filmstrip_frames,
        (SELECT COUNT(*) FROM comments c WHERE c.version_id = v.id AND c.kind = 'comment' AND c.parent_id IS NULL) AS comment_count
       FROM versions v WHERE v.asset_id = ? ORDER BY v.position`,
      assetId
    )
    .map((v) => versionOut(v, { download, share }));
}

export function versionOut(v, { download = false, share = null } = {}) {
  return {
    id: v.id,
    assetId: v.asset_id,
    number: v.position,
    fileName: v.file_name,
    mime: v.mime,
    kind: v.kind,
    size: v.size,
    duration: v.duration,
    width: v.width,
    height: v.height,
    fps: v.fps,
    playable: !!v.playable,
    createdAt: v.created_at,
    note: v.note || '',
    commentCount: v.comment_count ?? 0,
    src: signedUrl('media', v.id, { share }),
    thumb: v.has_thumb ? signedUrl('thumb', v.id) : null,
    filmstrip: v.has_strip ? signedUrl('filmstrip', v.id) : null,
    filmstripFrames: v.filmstrip_frames || 0,
    download: download ? signedUrl('media', v.id, { download: true, share }) : null,
  };
}

export function commentList(versionId, { forOwner = false, reviewerHash = null } = {}) {
  const ownerPhoto = ownerAvatarUrl();
  const me = forOwner ? 'owner' : reviewerHash;
  const likes = new Map();
  for (const l of q.all(
    'SELECT l.comment_id, l.liker_key, l.liker_name FROM comment_likes l JOIN comments c ON c.id = l.comment_id WHERE c.version_id = ? ORDER BY l.created_at',
    versionId
  )) {
    if (!likes.has(l.comment_id)) likes.set(l.comment_id, { names: [], mine: false });
    const e = likes.get(l.comment_id);
    e.names.push(l.liker_name);
    if (me && l.liker_key === me) e.mine = true;
  }
  return q.all(
    `SELECT c.*, rp.id AS avatar_id, rp.updated_at AS avatar_at FROM comments c
       LEFT JOIN reviewer_profiles rp ON rp.key_hash = c.author_key AND rp.avatar IS NOT NULL AND c.is_owner = 0
      WHERE c.version_id = ? ORDER BY c.created_at`,
    versionId
  ).map((c) => ({
    id: c.id,
    versionId: c.version_id,
    parentId: c.parent_id,
    kind: c.kind,
    authorName: c.author_name,
    authorEmail: forOwner ? c.author_email : undefined,
    authorAvatar: c.is_owner ? ownerPhoto : reviewerAvatarUrl(c.avatar_id, c.avatar_at),
    isOwner: !!c.is_owner,
    body: c.body,
    timeIn: c.time_in,
    timeOut: c.time_out,
    annotation: c.annotation ? JSON.parse(c.annotation) : null,
    area: c.area ? JSON.parse(c.area) : null,
    completed: !!c.completed,
    seen: !!c.seen,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    mine: forOwner ? !!c.is_owner : !!reviewerHash && c.author_key === reviewerHash,
    likes: likes.get(c.id)?.names.length || 0,
    likedBy: likes.get(c.id)?.names || [],
    liked: !!likes.get(c.id)?.mine,
  }));
}

/** Thumbs-up a comment, or take it back. Returns whether it is liked now. */
export function toggleLike(commentId, key, name) {
  const had = q.get('SELECT 1 FROM comment_likes WHERE comment_id = ? AND liker_key = ?', commentId, key);
  if (had) q.run('DELETE FROM comment_likes WHERE comment_id = ? AND liker_key = ?', commentId, key);
  else q.run('INSERT INTO comment_likes(comment_id, liker_key, liker_name, created_at) VALUES(?, ?, ?, ?)', commentId, key, name, Date.now());
  return !had;
}

// ---------- comment validation ----------
const TOOLS = new Set(['pen', 'line', 'arrow', 'rect', 'ellipse']);
function cleanAnnotation(a) {
  if (!a) return null;
  if (typeof a !== 'object' || !Array.isArray(a.shapes)) throw httpError(400, 'Invalid drawing');
  let budget = 6000; // points across the whole drawing: plenty for real sketches
  const shapes = a.shapes.slice(0, 200).map((s) => {
    if (!TOOLS.has(s?.t)) throw httpError(400, 'Invalid drawing tool');
    const pts = Array.isArray(s.p) ? s.p.slice(0, Math.max(0, budget)) : [];
    budget -= pts.length;
    if (pts.length < 1) throw httpError(400, 'Invalid drawing');
    return {
      t: s.t,
      c: /^#[0-9a-fA-F]{6}$/.test(s.c) ? s.c : '#ff3b30',
      w: Math.min(24, Math.max(1, Number(s.w) || 4)),
      p: pts.map((pt) => [clamp01(pt?.[0]), clamp01(pt?.[1])]),
    };
  });
  return shapes.length ? { shapes } : null;
}
// A marked area of the frame: a box {x, y, w, h}, or a pin when w and h are 0.
function cleanArea(a) {
  if (!a) return null;
  if (typeof a !== 'object') throw httpError(400, 'Invalid area');
  const x = clamp01(a.x);
  const y = clamp01(a.y);
  let w = Math.min(clamp01(a.w), 1 - x);
  let h = Math.min(clamp01(a.h), 1 - y);
  if (w < 0.005 || h < 0.005) w = h = 0;
  return { x, y, w: Math.round(w * 10000) / 10000, h: Math.round(h * 10000) / 10000 };
}
const clamp01 = (n) => Math.round(Math.min(1, Math.max(0, Number(n) || 0)) * 10000) / 10000;

export function cleanCommentInput(input, version, { isReply }) {
  const body = String(input.body ?? '').trim().slice(0, 5000);
  const annotation = isReply ? null : cleanAnnotation(input.annotation);
  const area = isReply ? null : cleanArea(input.area);
  if (!body && !annotation) throw httpError(400, 'Comment is empty');
  if (area && !body) throw httpError(400, 'Write a comment for the marked area');
  let timeIn = null;
  let timeOut = null;
  if (!isReply && input.timeIn !== null && input.timeIn !== undefined && input.timeIn !== '') {
    const max = (version.duration || 0) + 1;
    timeIn = Math.min(max, Math.max(0, Number(input.timeIn) || 0));
    if (input.timeOut !== null && input.timeOut !== undefined && input.timeOut !== '') {
      const t = Math.min(max, Math.max(0, Number(input.timeOut) || 0));
      if (t > timeIn) timeOut = t;
    }
  }
  return { body, annotation, area, timeIn, timeOut };
}

// ---------- housekeeping ----------
export function renumber(assetId) {
  q.all('SELECT id FROM versions WHERE asset_id = ? ORDER BY position', assetId).forEach((v, i) =>
    q.run('UPDATE versions SET position = ? WHERE id = ?', i + 1, v.id)
  );
}

// Remove files from storage in the background; the database is already updated.
export function removeFilesLater(fileIds) {
  const ids = [...new Set(fileIds.filter(Boolean))];
  if (!ids.length) return;
  (async () => {
    for (const id of ids) {
      try {
        await storage.remove(id);
      } catch (e) {
        console.error(`[storage] could not remove ${id}: ${e.message}`);
      }
    }
  })();
}

// Something happened in a project: it is in use, so its auto-delete clock starts again.
export function touchProject(projectId, t = Date.now()) {
  q.run('UPDATE projects SET updated_at = ?, active_at = ?, warned_at = NULL WHERE id = ?', t, t, projectId);
}

export function touchAsset(assetId) {
  const t = Date.now();
  const a = q.get('SELECT project_id FROM assets WHERE id = ?', assetId);
  q.run('UPDATE assets SET updated_at = ? WHERE id = ?', t, assetId);
  if (a) touchProject(a.project_id, t);
}
