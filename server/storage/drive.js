// Google Drive storage backend.
// Uses the narrow "drive.file" scope: the app can only see files it created itself,
// never the rest of your Drive.
import { Readable } from 'node:stream';
import { config } from '../config.js';
import { q, getSetting, setSetting } from '../db.js';
import { httpError } from '../util.js';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

export function createDriveStorage() {
  let cached = null; // { token, exp }

  async function accessToken() {
    if (cached && cached.exp > Date.now() + 60_000) return cached.token;
    const refresh = getSetting('google_refresh_token');
    if (!refresh) throw httpError(503, 'Google Drive is not connected. Sign out and sign in again to reconnect it.');
    const res = await fetch(config.googleTokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        refresh_token: refresh,
        grant_type: 'refresh_token',
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) {
      if (j.error === 'invalid_grant') setSetting('drive_status', 'disconnected');
      throw httpError(503, `Google Drive authorization failed (${j.error || res.status}). Sign out and sign in again to reconnect Drive.`);
    }
    setSetting('drive_status', 'ok');
    cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    return cached.token;
  }

  function primeToken(token, expiresIn) {
    cached = { token, exp: Date.now() + (expiresIn || 3600) * 1000 };
  }

  async function api(method, path, { query, json, headers = {}, raw = false, signal } = {}) {
    const url = new URL(config.googleApiBase + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined) url.searchParams.set(k, v);
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${await accessToken()}`,
        ...(json ? { 'content-type': 'application/json; charset=UTF-8' } : {}),
        ...headers,
      },
      body: json ? JSON.stringify(json) : undefined,
      signal,
      redirect: 'manual',
    });
    if (raw) return res;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let msg = text;
      try { msg = JSON.parse(text).error.message; } catch {}
      if (res.status === 401) cached = null;
      throw httpError(res.status === 404 ? 404 : 502, `Google Drive: ${msg || res.status}`, { driveStatus: res.status });
    }
    return res.status === 204 ? null : res.json();
  }

  async function createFolder(name, parentId) {
    return api('POST', '/drive/v3/files', {
      query: { fields: 'id' },
      json: { name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) },
    });
  }

  async function folderAlive(id) {
    try {
      const f = await api('GET', `/drive/v3/files/${encodeURIComponent(id)}`, { query: { fields: 'id,trashed' } });
      return !f.trashed;
    } catch (e) {
      if (e.extra?.driveStatus === 404) return false;
      throw e;
    }
  }

  async function ensureRoot() {
    let id = getSetting('drive_root_folder_id');
    if (id && (await folderAlive(id))) return id;
    id = (await createFolder(config.driveFolderName)).id;
    setSetting('drive_root_folder_id', id);
    return id;
  }

  async function parseSession(res) {
    if (res.status === 308) {
      const range = res.headers.get('range'); // "bytes=0-12345"
      const received = range ? Number(range.split('-')[1]) + 1 : 0;
      return { done: false, received };
    }
    if (res.status === 200 || res.status === 201) {
      const j = await res.json();
      return { done: true, fileId: j.id, received: Number(j.size) };
    }
    const text = await res.text().catch(() => '');
    if (res.status === 404 || res.status === 410) throw httpError(410, 'The upload session expired. Please upload the file again.');
    throw httpError(502, `Google Drive rejected the upload (${res.status}) ${text.slice(0, 300)}`);
  }

  return {
    name: 'drive',
    supportsDirectUpload: true,
    primeToken,
    ensureRoot,

    async ensureProjectFolder(project) {
      if (project.storage_folder_id && (await folderAlive(project.storage_folder_id))) return project.storage_folder_id;
      const root = await ensureRoot();
      const { id } = await createFolder(project.name, root);
      q.run('UPDATE projects SET storage_folder_id = ? WHERE id = ?', id, project.id);
      return id;
    },

    async createUpload({ uploadId, name, mime, size, parentId, origin }) {
      const res = await api('POST', '/upload/drive/v3/files', {
        raw: true,
        query: { uploadType: 'resumable', fields: 'id,size' },
        json: { name, parents: [parentId], mimeType: mime || 'application/octet-stream', appProperties: { cutroomUpload: uploadId } },
        headers: {
          'x-upload-content-type': mime || 'application/octet-stream',
          'x-upload-content-length': String(size),
          // With an Origin on the initial request, Google allows the browser to
          // send the file bytes to the session URL directly (CORS).
          ...(origin ? { origin } : {}),
        },
      });
      if (!res.ok) {
        const t = await res.text().catch(() => '');
        throw httpError(502, `Google Drive could not start the upload (${res.status}) ${t.slice(0, 300)}`);
      }
      const session = res.headers.get('location');
      if (!session) throw httpError(502, 'Google Drive did not return an upload session.');
      return { session, directUrl: session };
    },

    async uploadChunk(session, { offset, total, buffer }) {
      const end = offset + buffer.length - 1;
      const res = await fetch(session, {
        method: 'PUT',
        headers: { 'content-range': `bytes ${offset}-${end}/${total}` },
        body: buffer,
        redirect: 'manual',
      });
      return parseSession(res);
    },

    async uploadStatus(session, total) {
      const res = await fetch(session, {
        method: 'PUT',
        headers: { 'content-range': `bytes */${total}` },
        body: '',
        redirect: 'manual',
      });
      return parseSession(res);
    },

    async cancelUpload(session) {
      await fetch(session, { method: 'DELETE' }).catch(() => {});
    },

    async verifyFile(fileId) {
      const f = await api('GET', `/drive/v3/files/${encodeURIComponent(fileId)}`, { query: { fields: 'id,size,appProperties,trashed' } });
      return { id: f.id, size: Number(f.size), uploadId: f.appProperties?.cutroomUpload, trashed: !!f.trashed };
    },

    async openRead(fileId, range, signal) {
      const res = await api('GET', `/drive/v3/files/${encodeURIComponent(fileId)}`, {
        raw: true,
        signal,
        query: { alt: 'media' },
        headers: range ? { range } : {},
      });
      if (res.status === 416) return { status: 416, headers: {}, body: null };
      if (res.status !== 200 && res.status !== 206) {
        const t = await res.text().catch(() => '');
        if (res.status === 401) cached = null;
        throw httpError(res.status === 404 ? 404 : 502, `Google Drive could not stream this file (${res.status}) ${t.slice(0, 200)}`);
      }
      return {
        status: res.status,
        headers: {
          'content-length': res.headers.get('content-length'),
          'content-range': res.headers.get('content-range'),
        },
        body: Readable.fromWeb(res.body),
      };
    },

    // Files go to Drive's trash (recoverable for 30 days) rather than being destroyed.
    async remove(fileId) {
      try {
        await api('PATCH', `/drive/v3/files/${encodeURIComponent(fileId)}`, { query: { fields: 'id' }, json: { trashed: true } });
      } catch (e) {
        if (e.extra?.driveStatus !== 404) throw e;
      }
    },
    async removeFolder(folderId) {
      return this.remove(folderId);
    },
    // A project folder in the trash takes everything inside it along; restoring the
    // folder brings those files back too.
    async trashFolder(folderId) {
      return this.remove(folderId);
    },
    async untrashFolder(folderId) {
      try {
        await api('PATCH', `/drive/v3/files/${encodeURIComponent(folderId)}`, { query: { fields: 'id' }, json: { trashed: false } });
      } catch (e) {
        if (e.extra?.driveStatus === 404) throw httpError(410, "Google Drive has already permanently deleted this project's files, so it can't be restored.");
        throw e;
      }
    },
    // Permanent: skips the trash. For a folder, everything inside it goes too.
    async destroy(fileId) {
      try {
        await api('DELETE', `/drive/v3/files/${encodeURIComponent(fileId)}`);
      } catch (e) {
        if (e.extra?.driveStatus !== 404) throw e;
      }
    },
    async renameFolder(folderId, name) {
      await api('PATCH', `/drive/v3/files/${encodeURIComponent(folderId)}`, { query: { fields: 'id' }, json: { name } }).catch(() => {});
    },

    async accountInfo() {
      const a = await api('GET', '/drive/v3/about', { query: { fields: 'storageQuota,user(emailAddress,displayName)' } });
      return {
        email: a.user?.emailAddress,
        limit: a.storageQuota?.limit ? Number(a.storageQuota.limit) : null,
        usage: Number(a.storageQuota?.usage || 0),
      };
    },
  };
}
