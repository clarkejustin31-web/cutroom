import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
export const httpError = (status, message, extra) => new HttpError(status, message, extra);

export const newId = (bytes = 12) => crypto.randomBytes(bytes).toString('base64url');
export const now = () => Date.now();

export const GB = 1024 ** 3;

export function baseName(fileName) {
  const n = String(fileName || 'Untitled').split(/[\\/]/).pop();
  const i = n.lastIndexOf('.');
  return (i > 0 ? n.slice(0, i) : n).slice(0, 200) || 'Untitled';
}

export function cleanName(name, fallback = 'Untitled') {
  const s = String(name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
  return s || fallback;
}

export function kindOf(mime, name = '') {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  const ext = String(name).toLowerCase().split('.').pop();
  if (['mp4', 'mov', 'm4v', 'webm', 'mkv', 'mxf', 'avi'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'heic'].includes(ext)) return 'image';
  if (['wav', 'mp3', 'aac', 'm4a', 'flac', 'aif', 'aiff'].includes(ext)) return 'audio';
  return 'other';
}
