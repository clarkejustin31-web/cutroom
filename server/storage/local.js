// Local-disk storage backend: for trying Cutroom out, or running it without Google Drive.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { httpError, newId } from '../util.js';

export function createLocalStorage() {
  const filesDir = path.join(config.dataDir, 'files');
  const tmpDir = path.join(config.dataDir, 'tmp');
  fs.mkdirSync(filesDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const safe = (id) => {
    if (!/^[A-Za-z0-9_-]+$/.test(String(id))) throw httpError(400, 'Bad file id');
    return id;
  };
  const tmpPath = (session) => path.join(tmpDir, safe(session));
  const filePath = (id) => path.join(filesDir, safe(id));
  const size = async (p) => (await fsp.stat(p).catch(() => null))?.size ?? 0;

  return {
    name: 'local',
    supportsDirectUpload: false,
    async ensureProjectFolder() {
      return null;
    },
    async createUpload({ uploadId }) {
      await fsp.writeFile(tmpPath(uploadId), '');
      return { session: uploadId, directUrl: null };
    },
    async uploadChunk(session, { offset, total, buffer }) {
      const p = tmpPath(session);
      if (!fs.existsSync(p)) throw httpError(410, 'The upload session expired. Please upload the file again.');
      const have = await size(p);
      if (offset !== have) return { done: false, received: have };
      const fh = await fsp.open(p, 'r+');
      try {
        await fh.write(buffer, 0, buffer.length, offset);
      } finally {
        await fh.close();
      }
      const received = offset + buffer.length;
      if (received < total) return { done: false, received };
      const fileId = newId(16);
      await fsp.rename(p, filePath(fileId));
      return { done: true, fileId, received };
    },
    async uploadStatus(session) {
      const p = tmpPath(session);
      if (!fs.existsSync(p)) throw httpError(410, 'The upload session expired. Please upload the file again.');
      return { done: false, received: await size(p) };
    },
    async cancelUpload(session) {
      await fsp.rm(tmpPath(session), { force: true });
    },
    async verifyFile(fileId) {
      const s = await fsp.stat(filePath(fileId)).catch(() => null);
      if (!s) throw httpError(404, 'File not found');
      return { id: fileId, size: s.size, uploadId: null, trashed: false };
    },
    async openRead(fileId, range) {
      const p = filePath(fileId);
      const stat = await fsp.stat(p).catch(() => null);
      if (!stat) throw httpError(404, 'File not found');
      const total = stat.size;
      if (!range) {
        return { status: 200, headers: { 'content-length': String(total) }, body: fs.createReadStream(p) };
      }
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m || (m[1] === '' && m[2] === '')) return { status: 416, headers: { 'content-range': `bytes */${total}` }, body: null };
      let start, end;
      if (m[1] === '') {
        start = Math.max(0, total - Number(m[2]));
        end = total - 1;
      } else {
        start = Number(m[1]);
        end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1);
      }
      if (start >= total || start > end) return { status: 416, headers: { 'content-range': `bytes */${total}` }, body: null };
      return {
        status: 206,
        headers: { 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${total}` },
        body: fs.createReadStream(p, { start, end }),
      };
    },
    async remove(fileId) {
      await fsp.rm(filePath(fileId), { force: true });
    },
    async removeFolder() {},
    // Local mode keeps files where they are until a project is permanently deleted.
    async trashFolder() {},
    async untrashFolder() {},
    async destroy(fileId) {
      await fsp.rm(filePath(fileId), { force: true });
    },
    async renameFolder() {},
    async accountInfo() {
      try {
        const s = await fsp.statfs(config.dataDir);
        return { email: null, limit: s.blocks * s.bsize, usage: (s.blocks - s.bavail) * s.bsize };
      } catch {
        return null;
      }
    },
  };
}
