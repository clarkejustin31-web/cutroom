// Clean-up of projects nobody has used for a long time.
//
// The rules, in order:
//  1. A project is "in use" whenever something happens in it: an upload, a comment,
//     an approval, a new review link, or a client opening one of its links.
//  2. After AUTO-DELETE DAYS without use (Settings, default 90), the owner is reminded
//     inside Cutroom. Nothing is deleted until the reminder has been on screen for at
//     least NOTICE_DAYS. If the owner never opens Cutroom, nothing is deleted.
//  3. "Keep" restarts the clock; "Never auto-delete" exempts the project for good.
//  4. Deleted projects (by the owner or automatically) go to Recently deleted. Their
//     files go to the Google Drive trash, and Restore brings everything back
//     (files, versions, comments, review links) for RESTORE_DAYS.
//  5. After that, or on "Delete forever", the files are permanently deleted.
import { q, getSetting } from './db.js';
import { storage } from './storage/index.js';
import { httpError } from './util.js';
import { storageSummary, touchProject } from './model.js';

export const DAY = 864e5;
export const NOTICE_DAYS = 14;
export const RESTORE_DAYS = 30; // the same as Google Drive's trash
export const AUTO_DELETE_CHOICES = [30, 60, 90, 180, 365];

export function autoDeleteSettings() {
  return {
    enabled: getSetting('auto_delete_enabled', '1') === '1',
    days: Number(getSetting('auto_delete_days')) || 90,
  };
}

// What the clean-up will do with a project, for display and for the sweep.
export function cleanupState(p, s = autoDeleteSettings(), now = Date.now()) {
  if (p.keep_forever) return { state: 'kept' };
  if (!s.enabled) return { state: 'off' };
  const activeAt = p.active_at || p.created_at;
  const dueAt = activeAt + s.days * DAY;
  const idleDays = Math.floor((now - activeAt) / DAY);
  if (now < dueAt - NOTICE_DAYS * DAY) return { state: 'ok', dueAt, idleDays };
  // Never sooner than NOTICE_DAYS after the owner first saw the reminder.
  const deleteAt = Math.max(dueAt, (p.warned_at || now) + NOTICE_DAYS * DAY);
  return { state: 'warning', deleteAt, idleDays, seen: !!p.warned_at };
}

// The reminder banner calls this once it is on screen.
export function markReminderSeen(ids, now = Date.now()) {
  for (const id of ids) q.run('UPDATE projects SET warned_at = ? WHERE id = ? AND warned_at IS NULL AND deleted_at IS NULL', now, id);
}

const projectSize = (id) =>
  q.get('SELECT COALESCE(SUM(v.size), 0) AS n FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.project_id = ?', id).n;

export async function moveToTrash(projectId, by) {
  const p = q.get('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL', projectId);
  if (!p) throw httpError(404, 'Project not found');
  q.run('UPDATE projects SET deleted_at = ?, deleted_by = ? WHERE id = ?', Date.now(), by, p.id);
  // The database is the source of truth: if Drive can't be reached now, the files simply
  // stay where they are until the project is restored or permanently deleted.
  if (p.storage_folder_id) {
    await storage.trashFolder(p.storage_folder_id).catch((e) => console.error(`[cleanup] could not trash folder of "${p.name}": ${e.message}`));
  }
}

export async function restoreFromTrash(projectId) {
  const p = q.get('SELECT * FROM projects WHERE id = ? AND deleted_at IS NOT NULL', projectId);
  if (!p) throw httpError(404, 'This project is not in Recently deleted');
  const size = projectSize(p.id);
  const st = storageSummary();
  if (st.used + st.reserved + size > st.limit) {
    throw httpError(413, `Restoring “${p.name}” needs ${(size / 1024 ** 3).toFixed(1)} GB, which is more than is left in your storage allowance. Free up space or raise the allowance in Settings first.`);
  }
  if (p.storage_folder_id) await storage.untrashFolder(p.storage_folder_id);
  q.run('UPDATE projects SET deleted_at = NULL, deleted_by = NULL WHERE id = ?', p.id);
  touchProject(p.id); // restoring counts as use: the clock starts again
}

export async function deleteForever(projectId) {
  const p = q.get('SELECT * FROM projects WHERE id = ? AND deleted_at IS NOT NULL', projectId);
  if (!p) throw httpError(404, 'This project is not in Recently deleted');
  const files = q.all('SELECT v.storage_file_id AS f FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.project_id = ?', p.id).map((r) => r.f);
  if (p.storage_folder_id) await storage.destroy(p.storage_folder_id);
  else for (const f of files) await storage.destroy(f);
  q.run('DELETE FROM projects WHERE id = ?', p.id);
}

export function trashList(now = Date.now()) {
  return q
    .all(
      `SELECT p.id, p.name, p.deleted_at, p.deleted_by,
        (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
        (SELECT COALESCE(SUM(v.size), 0) FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.project_id = p.id) AS size
       FROM projects p WHERE p.deleted_at IS NOT NULL ORDER BY p.deleted_at DESC`
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      assetCount: p.asset_count,
      size: p.size,
      deletedAt: p.deleted_at,
      deletedBy: p.deleted_by,
      purgeAt: p.deleted_at + RESTORE_DAYS * DAY,
      daysLeft: Math.max(0, Math.ceil((p.deleted_at + RESTORE_DAYS * DAY - now) / DAY)),
    }));
}

let running = false;
export async function housekeeping(now = Date.now()) {
  if (running) return;
  running = true;
  try {
    const s = autoDeleteSettings();
    if (s.enabled) {
      // Only projects whose reminder the owner has actually seen can be deleted.
      for (const p of q.all('SELECT * FROM projects WHERE deleted_at IS NULL AND keep_forever = 0 AND warned_at IS NOT NULL')) {
        const c = cleanupState(p, s, now);
        if (c.state === 'warning' && now >= c.deleteAt) {
          console.log(`[cleanup] "${p.name}" was not used for ${c.idleDays} days: moved to Recently deleted`);
          await moveToTrash(p.id, 'auto').catch((e) => console.error(`[cleanup] ${e.message}`));
        }
      }
    }
    for (const p of q.all('SELECT id, name FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < ?', now - RESTORE_DAYS * DAY)) {
      try {
        await deleteForever(p.id);
        console.log(`[cleanup] "${p.name}" was in Recently deleted for ${RESTORE_DAYS} days: permanently deleted`);
      } catch (e) {
        console.error(`[cleanup] could not permanently delete "${p.name}": ${e.message}`);
      }
    }
  } finally {
    running = false;
  }
}
