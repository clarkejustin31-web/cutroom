// Upload manager: chunked, resumable uploads with automatic retry.
// Bytes go straight from the browser to Google Drive when possible, otherwise through the server.
import { api, createStore, toast } from './lib.js';

export const uploadStore = createStore([]);
const listeners = new Set();
export const onUploaded = (f) => (listeners.add(f), () => listeners.delete(f));

let seq = 0;
const xhrs = new Map(); // upload id -> in-flight XMLHttpRequest
const MAX_PARALLEL = 2;
const update = (id, patch) => uploadStore.set((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
const get = (id) => uploadStore.get().find((u) => u.id === id);

// batch: { id, name } when the files came from one uploaded folder, so the transfers panel shows one row for them.
export function queueUploads(files, { projectId, folderId = null, assetId = null, batch = null }) {
  const items = [...files].filter((f) => f.size > 0);
  if (!items.length) return toast('Those files are empty', 'error');
  uploadStore.set((list) => [
    ...list,
    // newAsset: this upload makes a new file card (not a new version of an existing one).
    ...items.map((file) => ({ id: ++seq, file, name: file.name, size: file.size, projectId, folderId, assetId, newAsset: !assetId, batch, status: 'queued', loaded: 0, speed: 0 })),
  ]);
  pump();
}

export function cancelUpload(id) {
  const u = get(id);
  if (!u) return;
  xhrs.get(id)?.abort();
  xhrs.delete(id);
  if (u.uploadId && u.status !== 'done') api(`/api/uploads/${u.uploadId}`, { method: 'DELETE' }).catch(() => {});
  uploadStore.set((list) => list.filter((x) => x.id !== id));
  pump();
}
export function retryUpload(id) {
  update(id, { status: 'queued', error: null, loaded: 0, uploadId: null });
  pump();
}
export const clearFinished = () => uploadStore.set((l) => l.filter((u) => u.status !== 'done'));
export const activeCount = () => uploadStore.get().filter((u) => ['queued', 'uploading', 'finishing'].includes(u.status)).length;

window.addEventListener('beforeunload', (e) => {
  if (uploadStore.get().some((u) => u.status === 'uploading' || u.status === 'finishing')) {
    e.preventDefault();
    e.returnValue = '';
  }
});

function pump() {
  const list = uploadStore.get();
  let running = list.filter((u) => u.status === 'uploading' || u.status === 'finishing').length;
  for (const u of list) {
    if (running >= MAX_PARALLEL) break;
    if (u.status === 'queued') {
      running++;
      run(u.id);
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function xhrPut(url, blob, headers, onProgress, id) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    xhrs.set(id, x);
    x.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => onProgress(e.loaded);
    x.onload = () => resolve({ status: x.status, text: x.responseText, range: (x.getAllResponseHeaders().match(/^range:\s*(.+)$/im) || [])[1]?.trim() || null });
    x.onerror = () => resolve({ status: 0 });
    x.ontimeout = () => resolve({ status: 0 });
    x.onabort = () => resolve({ status: -1 });
    x.timeout = 10 * 60 * 1000;
    x.send(blob);
  });
}

async function run(id) {
  const item = get(id);
  if (!item) return;
  const { file } = item;
  update(id, { status: 'uploading', loaded: 0, error: null, startedAt: Date.now() });
  const metaPromise = probeFile(file).catch(() => ({ meta: { playable: false } }));

  try {
    const init = await api('/api/uploads', {
      method: 'POST',
      body: { projectId: item.projectId, folderId: item.folderId, assetId: item.assetId, name: file.name, size: file.size, mime: file.type || guessMime(file.name) },
    });
    update(id, { uploadId: init.uploadId });
    const live = () => get(id);
    let mode = init.directUrl ? 'direct' : 'proxy';
    let offset = 0;
    let fileId = null;
    let failures = 0;
    let lastT = Date.now();
    let lastLoaded = 0;

    const status = async () => {
      const s = await api(`/api/uploads/${init.uploadId}/status`);
      return s;
    };

    while (offset < file.size) {
      if (!live()) return; // cancelled
      const end = Math.min(offset + init.chunkSize, file.size);
      const chunk = file.slice(offset, end);
      const onProgress = (n) => {
        const loaded = offset + n;
        const t = Date.now();
        if (t - lastT > 700) {
          const speed = ((loaded - lastLoaded) / (t - lastT)) * 1000;
          lastT = t;
          lastLoaded = loaded;
          update(id, { loaded, speed: live()?.speed ? live().speed * 0.6 + speed * 0.4 : speed });
        } else update(id, { loaded });
      };
      let r;
      if (mode === 'direct') {
        r = await xhrPut(init.directUrl, chunk, { 'Content-Range': `bytes ${offset}-${end - 1}/${file.size}` }, onProgress, id);
        if (r.status === -1) return;
        if (r.status === 308) {
          if (r.range) offset = Number(r.range.split('-')[1]) + 1;
          else {
            const s = await status(); // Range header hidden by CORS: ask the server
            if (s.done) offset = file.size;
            else offset = s.received;
          }
          failures = 0;
          continue;
        }
        if (r.status === 200 || r.status === 201) {
          try {
            fileId = JSON.parse(r.text).id;
          } catch {}
          offset = file.size;
          break;
        }
        if (r.status === 0 && offset === 0) {
          // Browser can't talk to Google directly (network/CORS): relay through the server.
          mode = 'proxy';
          const s = await status().catch(() => ({ received: 0 }));
          offset = s.done ? file.size : s.received;
          continue;
        }
        if (r.status === 404 || r.status === 410) throw new Error('The upload session expired. Try again.');
      } else {
        r = await xhrPut(`/api/uploads/${init.uploadId}/chunk?offset=${offset}`, chunk, { 'Content-Type': 'application/octet-stream' }, onProgress, id);
        if (r.status === -1) return;
        if (r.status === 200) {
          const j = JSON.parse(r.text);
          offset = j.done ? file.size : j.received;
          failures = 0;
          continue;
        }
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) {
          let msg = `Upload failed (${r.status})`;
          try {
            msg = JSON.parse(r.text).error || msg;
          } catch {}
          throw new Error(msg);
        }
      }
      // Network error or 5xx: back off, then find out how much actually arrived.
      failures++;
      if (failures > 8) throw new Error('Upload keeps failing. Check your connection and retry.');
      update(id, { retrying: true });
      await sleep(Math.min(30000, 1000 * 2 ** failures));
      if (!live()) return;
      try {
        const s = await status();
        offset = s.done ? file.size : s.received;
        if (mode === 'direct' && failures >= 2) mode = 'proxy';
      } catch {}
      update(id, { retrying: false });
    }

    update(id, { status: 'finishing', loaded: file.size });
    const probe = await Promise.race([metaPromise, sleep(20000).then(() => ({ meta: { playable: true } }))]);
    const done = await api(`/api/uploads/${init.uploadId}/complete`, {
      method: 'POST',
      body: { fileId, meta: probe.meta, thumb: probe.thumb, filmstrip: probe.filmstrip, filmstripFrames: probe.filmstripFrames, peaks: probe.peaks },
    });
    update(id, { status: 'done', assetId: done.asset.id, doneAt: Date.now() });
    listeners.forEach((f) => f({ projectId: item.projectId, folderId: item.folderId, asset: done.asset }));
    setTimeout(() => {
      if (!uploadStore.get().some((u) => u.status !== 'done')) clearFinished();
    }, 8000);
    if (probe.meta && probe.meta.kind === 'video' && !probe.meta.playable) {
      toast(`${file.name} was stored, but browsers can't play it (e.g. ProRes). Upload an H.264 MP4 for review.`, 'error', 9000);
    }
  } catch (e) {
    if (get(id)) update(id, { status: 'failed', error: e.message || String(e) });
  } finally {
    xhrs.delete(id);
    pump();
  }
}

function guessMime(name) {
  const ext = name.toLowerCase().split('.').pop();
  return (
    { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mxf: 'application/mxf',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff',
      mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', pdf: 'application/pdf' }[ext] || 'application/octet-stream'
  );
}

// ---------------- probing: duration, size, thumbnail, filmstrip, frame rate ----------------
function waitFor(el, ev, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => (cleanup(), reject(new Error('timeout'))), ms);
    const ok = () => (cleanup(), resolve());
    const bad = () => (cleanup(), reject(new Error('media error')));
    const cleanup = () => {
      clearTimeout(t);
      el.removeEventListener(ev, ok);
      el.removeEventListener('error', bad);
    };
    el.addEventListener(ev, ok, { once: true });
    el.addEventListener('error', bad, { once: true });
  });
}

function frameTo(canvas, source, sw, sh, dx, w, h) {
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, sw, sh, dx, 0, w, h);
}

export async function probeFile(file) {
  const type = file.type || guessMime(file.name);
  if (type.startsWith('image/')) return probeImage(file);
  if (type.startsWith('audio/')) return probeAudio(file);
  if (type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)) return probeVideo(file);
  return { meta: { kind: 'other', playable: false } };
}

async function probeImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = 640;
    const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    frameTo(c, img, img.naturalWidth, img.naturalHeight, 0, w, h);
    return { meta: { kind: 'image', width: img.naturalWidth, height: img.naturalHeight, playable: true }, thumb: c.toDataURL('image/jpeg', 0.82) };
  } catch {
    return { meta: { kind: 'image', playable: false } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function probeAudio(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('audio');
  a.preload = 'metadata';
  a.src = url;
  try {
    await waitFor(a, 'loadedmetadata', 15000);
    const peaks = await audioPeaks(file).catch(() => null);
    return { meta: { kind: 'audio', duration: isFinite(a.duration) ? a.duration : null, playable: true }, peaks };
  } catch {
    return { meta: { kind: 'audio', playable: false } };
  } finally {
    a.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

// Bar heights (0-100) for the waveform on audio cards. Decoding needs the whole file in memory,
// so very large files get no waveform.
async function audioPeaks(file, bars = 64) {
  if (file.size > 150 * 1024 * 1024) return null;
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Offline) return null;
  const ctx = new Offline(1, 1, 44100);
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const per = Math.max(1, Math.floor(buf.length / bars));
  const stride = Math.max(1, Math.floor(per / 4000)); // sample each bar, don't read every value
  const raw = [];
  for (let b = 0; b < bars; b++) {
    let peak = 0;
    for (let i = b * per, end = Math.min(buf.length, i + per); i < end; i += stride) {
      for (const d of chans) peak = Math.max(peak, Math.abs(d[i]));
    }
    raw.push(peak);
  }
  const max = Math.max(...raw);
  if (!(max > 0)) return null;
  return raw.map((v) => Math.round(Math.sqrt(v / max) * 100)); // sqrt lifts quiet passages so they stay visible
}

async function probeVideo(file) {
  const fpsPromise = detectFps(file).catch(() => null);
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  const out = { meta: { kind: 'video', playable: false } };
  try {
    await waitFor(v, 'loadedmetadata', 20000);
    const duration = isFinite(v.duration) ? v.duration : null;
    Object.assign(out.meta, { duration, width: v.videoWidth || null, height: v.videoHeight || null });
    if (v.videoWidth > 0) {
      out.meta.playable = true;
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      const seek = async (t) => {
        v.currentTime = Math.max(0, Math.min(t, (duration || 0) - 0.05));
        await waitFor(v, 'seeked', 8000);
      };
      // Poster frame
      await seek(duration ? Math.min(duration * 0.1, 3) : 0);
      const tw = 640;
      const th = Math.max(1, Math.round((vh / vw) * tw));
      const tc = Object.assign(document.createElement('canvas'), { width: tw, height: th });
      frameTo(tc, v, vw, vh, 0, tw, th);
      out.thumb = tc.toDataURL('image/jpeg', 0.8);
      // Filmstrip for hover-scrubbing
      if (duration && duration > 1) {
        try {
          const n = 12;
          const fw = 240;
          const fh = Math.max(1, Math.round((vh / vw) * fw));
          const fc = Object.assign(document.createElement('canvas'), { width: fw * n, height: fh });
          for (let i = 0; i < n; i++) {
            await seek(((i + 0.5) / n) * duration);
            frameTo(fc, v, vw, vh, i * fw, fw, fh);
          }
          out.filmstrip = fc.toDataURL('image/jpeg', 0.72);
          out.filmstripFrames = n;
        } catch {}
      }
    }
  } catch {
    // codec not supported in this browser
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
  out.meta.fps = await fpsPromise;
  return out;
}

// ---------- frame-rate detection from the MP4/MOV header ----------
const COMMON_FPS = [23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60, 100, 119.88, 120];
async function readBytes(file, start, len) {
  return new DataView(await file.slice(start, start + len).arrayBuffer());
}
const fourcc = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));

async function findTopBox(file, type) {
  let pos = 0;
  for (let i = 0; i < 10000 && pos + 8 <= file.size; i++) {
    const dv = await readBytes(file, pos, 16);
    let size = dv.getUint32(0);
    const t = fourcc(dv, 4);
    let header = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(8));
      header = 16;
    } else if (size === 0) size = file.size - pos;
    if (size < header) return null;
    if (t === type) return { start: pos, size, header };
    pos += size;
  }
  return null;
}

function* children(dv, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = fourcc(dv, p + 4);
    let header = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(p + 8));
      header = 16;
    } else if (size === 0) size = end - p;
    if (size < header || p + size > end) return;
    yield { type, start: p + header, end: p + size };
    p += size;
  }
}
const child = (dv, box, type) => {
  for (const c of children(dv, box.start, box.end)) if (c.type === type) return c;
  return null;
};

export async function detectFps(file) {
  const moov = await findTopBox(file, 'moov');
  if (!moov || moov.size > 128 * 1024 * 1024) return null;
  const dv = await readBytes(file, moov.start, moov.size);
  const root = { start: moov.header, end: moov.size };
  for (const trak of children(dv, root.start, root.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = child(dv, trak, 'mdia');
    if (!mdia) continue;
    const hdlr = child(dv, mdia, 'hdlr');
    if (!hdlr || fourcc(dv, hdlr.start + 8) !== 'vide') continue;
    const mdhd = child(dv, mdia, 'mdhd');
    const stbl = mdhd && child(dv, child(dv, mdia, 'minf') || { start: 0, end: 0 }, 'stbl');
    const stts = stbl && child(dv, stbl, 'stts');
    if (!stts) continue;
    const timescale = dv.getUint8(mdhd.start) === 1 ? dv.getUint32(mdhd.start + 20) : dv.getUint32(mdhd.start + 12);
    const entries = dv.getUint32(stts.start + 4);
    let best = 0;
    let bestDelta = 0;
    for (let i = 0; i < Math.min(entries, 5000); i++) {
      const count = dv.getUint32(stts.start + 8 + i * 8);
      const delta = dv.getUint32(stts.start + 12 + i * 8);
      if (count > best && delta > 0) {
        best = count;
        bestDelta = delta;
      }
    }
    if (!timescale || !bestDelta) continue;
    const fps = timescale / bestDelta;
    const snap = COMMON_FPS.find((c) => Math.abs(c - fps) < 0.02);
    return snap || Math.round(fps * 1000) / 1000;
  }
  return null;
}
