import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(path.join(config.dataDir, 'cutroom.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  storage_folder_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  active_at INTEGER,                         -- last upload, comment, approval or client view
  keep_forever INTEGER NOT NULL DEFAULT 0,   -- never auto-delete
  warned_at INTEGER,                         -- when the owner first saw the auto-delete reminder
  deleted_at INTEGER,                        -- in Recently deleted since then
  deleted_by TEXT                            -- 'owner' | 'auto'
);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS folders_project ON folders(project_id, parent_id);

-- An asset is one card in the grid: a single file or a stack of versions.
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'none',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS assets_folder ON assets(project_id, folder_id);

-- Each uploaded file. position 1 is the oldest version in the stack.
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  storage_file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT,
  kind TEXT NOT NULL DEFAULT 'other',
  size INTEGER NOT NULL DEFAULT 0,
  duration REAL,
  width INTEGER,
  height INTEGER,
  fps REAL,
  playable INTEGER NOT NULL DEFAULT 1,
  thumb BLOB,
  filmstrip BLOB,
  filmstrip_frames INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_asset ON versions(asset_id, position);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'comment',
  author_name TEXT NOT NULL,
  author_email TEXT,
  author_key TEXT,
  is_owner INTEGER NOT NULL DEFAULT 0,
  share_id TEXT,
  body TEXT NOT NULL,
  time_in REAL,
  time_out REAL,
  annotation TEXT,
  area TEXT,                      -- marked region {x,y,w,h} in 0..1 of the picture; w=h=0 is a pin
  completed INTEGER NOT NULL DEFAULT 0,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_version ON comments(version_id, created_at);

CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,            -- project | folder | asset | assets (a hand-picked set, in share_assets)
  target_id TEXT,
  name TEXT NOT NULL,
  password_hash TEXT,
  expires_at INTEGER,
  allow_download INTEGER NOT NULL DEFAULT 1,
  allow_comments INTEGER NOT NULL DEFAULT 1,
  allow_approve INTEGER NOT NULL DEFAULT 1,
  show_versions INTEGER NOT NULL DEFAULT 1,
  disabled INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  last_viewed_at INTEGER,
  created_at INTEGER NOT NULL
);

-- The files in a review link made from a selection (scope 'assets'), in the order chosen.
CREATE TABLE IF NOT EXISTS share_assets (
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (share_id, asset_id)
);
CREATE INDEX IF NOT EXISTS share_assets_asset ON share_assets(asset_id);

CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT,
  asset_id TEXT,
  file_name TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  session TEXT NOT NULL,
  storage_file_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

-- Thumbs-up on comments. liker_key is a reviewer's key hash, or 'owner'.
CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  liker_key TEXT NOT NULL,
  liker_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, liker_key)
);

-- A reviewer's optional photo, tied to the private key kept in their browser.
CREATE TABLE IF NOT EXISTS reviewer_profiles (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  avatar_type TEXT,
  avatar BLOB,
  updated_at INTEGER NOT NULL
);

-- What reviewers did, for the owner's notification bell and email alerts.
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,             -- comment | reply | approved | changes | view
  actor TEXT,
  actor_key TEXT,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  version_id TEXT,
  comment_id TEXT,
  share_id TEXT,
  body TEXT,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  emailed_at INTEGER
);
CREATE INDEX IF NOT EXISTS notifications_created ON notifications(created_at);
`);

// ---- upgrades for databases created by older versions ----
const projectCols = new Set(db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name));
for (const [col, def] of [
  ['active_at', 'INTEGER'],
  ['keep_forever', 'INTEGER NOT NULL DEFAULT 0'],
  ['warned_at', 'INTEGER'],
  ['deleted_at', 'INTEGER'],
  ['deleted_by', 'TEXT'],
]) {
  if (!projectCols.has(col)) db.exec(`ALTER TABLE projects ADD COLUMN ${col} ${def}`);
}
// Audio waveform for cards: up to 128 bar heights (0-100), comma separated.
const versionCols = new Set(db.prepare('PRAGMA table_info(versions)').all().map((c) => c.name));
if (!versionCols.has('peaks')) db.exec('ALTER TABLE versions ADD COLUMN peaks TEXT');
// The uploader's note on a version ("First cut, rough colour pass…"), shown to reviewers.
if (!versionCols.has('note')) db.exec('ALTER TABLE versions ADD COLUMN note TEXT');
// Watermark drawn over the picture for reviewers: viewer's name, date, address and this line.
const shareCols = new Set(db.prepare('PRAGMA table_info(shares)').all().map((c) => c.name));
if (!shareCols.has('watermark')) db.exec('ALTER TABLE shares ADD COLUMN watermark INTEGER NOT NULL DEFAULT 0');
if (!shareCols.has('watermark_text')) db.exec('ALTER TABLE shares ADD COLUMN watermark_text TEXT');
const commentCols = new Set(db.prepare('PRAGMA table_info(comments)').all().map((c) => c.name));
if (!commentCols.has('area')) db.exec('ALTER TABLE comments ADD COLUMN area TEXT');
// Projects without a recorded activity date get their latest known change.
db.exec(`UPDATE projects SET active_at = MAX(created_at, updated_at,
  COALESCE((SELECT MAX(a.updated_at) FROM assets a WHERE a.project_id = projects.id), 0)) WHERE active_at IS NULL`);

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) cache.set(sql, (s = db.prepare(sql)));
  return s;
}
const norm = (params) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));

export const q = {
  get: (sql, ...p) => stmt(sql).get(...norm(p)),
  all: (sql, ...p) => stmt(sql).all(...norm(p)),
  run: (sql, ...p) => stmt(sql).run(...norm(p)),
};

let depth = 0;
export function tx(fn) {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

export function getSetting(key, fallback = null) {
  const r = q.get('SELECT value FROM settings WHERE key = ?', key);
  return r ? r.value : fallback;
}
export function setSetting(key, value) {
  if (value === null || value === undefined) q.run('DELETE FROM settings WHERE key = ?', key);
  else q.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
}
