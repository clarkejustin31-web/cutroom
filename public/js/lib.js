import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import htm from 'htm';

export const html = htm.bind(h);

// ---------- tiny store ----------
export function createStore(initial) {
  let state = initial;
  const subs = new Set();
  return {
    get: () => state,
    set(next) {
      state = typeof next === 'function' ? next(state) : next;
      subs.forEach((f) => f(state));
    },
    subscribe(f) {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}
export function useStore(store) {
  const [s, set] = useState(store.get());
  useEffect(() => store.subscribe(set), [store]);
  return s;
}

// ---------- API ----------
export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ---------- routing ----------
export const route = createStore({ path: location.pathname, query: new URLSearchParams(location.search) });
export function navigate(to, { replace = false } = {}) {
  if (to === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState']({}, '', to);
  route.set({ path: location.pathname, query: new URLSearchParams(location.search) });
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => route.set({ path: location.pathname, query: new URLSearchParams(location.search) }));
// Intercept plain left-clicks on internal links.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (a.target || a.hasAttribute('download') || a.dataset.native !== undefined) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || /^\/(media|thumb|filmstrip|auth|api)\//.test(url.pathname)) return;
  e.preventDefault();
  navigate(url.pathname + url.search);
});

// ---------- toasts ----------
export const toasts = createStore([]);
let toastSeq = 0;
export function toast(message, type = 'info', ms = 4200) {
  const id = ++toastSeq;
  toasts.set((t) => [...t, { id, message, type }]);
  setTimeout(() => toasts.set((t) => t.filter((x) => x.id !== id)), ms);
}
export const toastError = (e) => toast(e?.message || String(e), 'error', 6500);

// ---------- formatting ----------
export function fmtBytes(n) {
  if (!n && n !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
export function fmtDuration(s) {
  if (!isFinite(s) || s === null) return '';
  s = Math.max(0, Math.round(s));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}
export function timeAgo(ts) {
  const d = (Date.now() - ts) / 1000;
  if (d < 45) return 'just now';
  if (d < 3600) return `${Math.round(d / 60)}m ago`;
  if (d < 86400) return `${Math.round(d / 3600)}h ago`;
  if (d < 86400 * 7) return `${Math.round(d / 86400)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 86400 * 300 ? 'numeric' : undefined });
}
export const fullDate = (ts) => new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

// Timecode. mode: 'smpte' (HH:MM:SS:FF), 'standard' (M:SS), 'frames'
export const frameOf = (t, fps) => Math.floor((t || 0) * fps + 1e-6);
export function fmtTC(t, fps = 24, mode = 'smpte') {
  if (!isFinite(t)) t = 0;
  if (mode === 'frames') return String(frameOf(t, fps));
  if (mode === 'standard') {
    const s = Math.floor(t);
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${String(mm).padStart(2, '0')}:${ss}`;
  }
  const base = Math.round(fps);
  let f = frameOf(t, fps);
  const ff = f % base;
  f = Math.floor(f / base);
  return [Math.floor(f / 3600), Math.floor(f / 60) % 60, f % 60, ff].map((n) => String(n).padStart(2, '0')).join(':');
}
export const FPS_OPTIONS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
export const fmtFps = (f) => (f ? String(Math.round(f * 1000) / 1000) : '24');

export function initials(name) {
  const p = String(name || '?').trim().split(/\s+/);
  return ((p[0]?.[0] || '?') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
const AVATAR_COLORS = ['#6c5cff', '#ff6b8b', '#2ec4b6', '#ff9f1c', '#3a86ff', '#8ac926', '#e76f51', '#c77dff', '#00b4d8', '#f15bb5'];
export function colorFor(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export const STATUSES = [
  { id: 'none', label: 'No status', color: '#6b6b7b' },
  { id: 'in_progress', label: 'In progress', color: '#f5a623' },
  { id: 'needs_review', label: 'Needs review', color: '#4f8cff' },
  { id: 'changes', label: 'Changes requested', color: '#ff5d5d' },
  { id: 'approved', label: 'Approved', color: '#29c76f' },
];
export const statusOf = (id) => STATUSES.find((s) => s.id === id) || STATUSES[0];

export const cls = (...a) => a.filter(Boolean).join(' ');
// Taller-than-wide pictures (phone video, Reels, Shorts, portrait photos) get a vertical frame.
// Returns null for landscape, square or unknown sizes; otherwise the CSS ratio and a short label.
const RATIOS = [[9, 16], [4, 5], [3, 4], [2, 3], [9, 19.5], [1, 2]];
export function portraitOf(w, h) {
  if (!(w > 0 && h > 0) || h < w * 1.04) return null;
  const r = w / h;
  const hit = RATIOS.find(([a, b]) => Math.abs(r - a / b) < 0.012);
  return { ratio: `${w} / ${h}`, label: hit ? `${hit[0]}:${hit[1]}` : 'Vertical' };
}
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Link copied', 'success');
}

// ---------- appearance & layout preferences ----------
// Kept in this browser for an instant start, and on the server (owner only) so they follow you.
export const ACCENTS = ['#3a86ff', '#6c5cff', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899'];
export const DASH_SECTIONS = {
  stats: { label: 'Status overview', width: 'full' },
  activity: { label: 'Notifications', width: 'half' },
  projects: { label: 'Projects', width: 'half' },
  feedback: { label: 'Recent feedback', width: 'half' },
  uploads: { label: 'Latest uploads', width: 'full' },
};
export const DEFAULT_PREFS = {
  theme: 'dark', // dark | light | system
  accent: ACCENTS[0],
  dashboard: { order: ['stats', 'activity', 'projects', 'feedback', 'uploads'], hidden: [] },
  sidebar: { collapsed: false, sort: 'name', pinned: [] },
  files: { view: 'grid', size: 'm' },
};
const HEX = /^#[0-9a-f]{6}$/i;
const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
function normalizePrefs(p) {
  p = p && typeof p === 'object' ? p : {};
  const D = DEFAULT_PREFS;
  const keys = Object.keys(DASH_SECTIONS);
  const order = (Array.isArray(p.dashboard?.order) ? p.dashboard.order : []).filter((k) => keys.includes(k));
  const legacySize = localStorage.getItem('cutroom_gridsize');
  return {
    v: 2,
    theme: pick(p.theme, ['dark', 'light', 'system'], D.theme),
    // v2 made blue the default; a saved purple from before then was the old default, not a choice.
    accent: HEX.test(p.accent) && !(!(p.v >= 2) && p.accent.toLowerCase() === '#6c5cff') ? p.accent.toLowerCase() : D.accent,
    dashboard: {
      order: [...new Set([...order, ...D.dashboard.order])],
      hidden: (Array.isArray(p.dashboard?.hidden) ? p.dashboard.hidden : []).filter((k) => keys.includes(k)),
    },
    sidebar: {
      collapsed: p.sidebar?.collapsed === true,
      sort: pick(p.sidebar?.sort, ['name', 'recent', 'created'], D.sidebar.sort),
      pinned: (Array.isArray(p.sidebar?.pinned) ? p.sidebar.pinned : []).filter((x) => typeof x === 'string').slice(0, 50),
    },
    files: {
      view: pick(p.files?.view, ['grid', 'list'], D.files.view),
      size: pick(p.files?.size || legacySize, ['s', 'm', 'l'], D.files.size),
    },
  };
}
function loadLocalPrefs() {
  try {
    return normalizePrefs(JSON.parse(localStorage.getItem('cutroom_prefs')));
  } catch {
    return normalizePrefs(null);
  }
}
export const prefs = createStore(loadLocalPrefs());

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (rgb, to, t) => '#' + rgb.map((c, i) => Math.round(c + (to[i] - c) * t).toString(16).padStart(2, '0')).join('');
const luminance = ([r, g, b]) => {
  const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
let systemQuery = null;
export function applyAppearance(p = prefs.get()) {
  const root = document.documentElement;
  systemQuery ||= matchMedia('(prefers-color-scheme: light)');
  root.dataset.theme = p.theme === 'system' ? (systemQuery.matches ? 'light' : 'dark') : p.theme;
  const rgb = hexRgb(p.accent);
  const light = root.dataset.theme === 'light';
  root.style.setProperty('--accent', p.accent);
  root.style.setProperty('--accent-hi', mix(rgb, light ? [0, 0, 0] : [255, 255, 255], 0.14));
  root.style.setProperty('--accent-soft', `rgba(${rgb.join(', ')}, ${light ? 0.12 : 0.16})`);
  // Dark text on light accents (yellow, lime), white text on everything else.
  root.style.setProperty('--on-accent', luminance(rgb) > 0.45 ? '#111116' : '#ffffff');
}
if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => prefs.get().theme === 'system' && applyAppearance());

let syncTimer = null;
let syncToServer = false;
/** Change preferences. Saved here at once and, for the owner, on the server shortly after. */
export function setPrefs(update) {
  const cur = prefs.get();
  const next = normalizePrefs(typeof update === 'function' ? update(cur) : { ...cur, ...update });
  localStorage.setItem('cutroom_prefs', JSON.stringify(next));
  prefs.set(next);
  applyAppearance(next);
  if (syncToServer) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => api('/api/prefs', { method: 'PUT', body: prefs.get() }).catch(() => {}), 600);
  }
}
/** Owner signed in: the server's copy wins; if the server has none (new or reset), keep this browser's. */
export function adoptServerPrefs(server) {
  syncToServer = true;
  if (server) {
    const next = normalizePrefs(server);
    localStorage.setItem('cutroom_prefs', JSON.stringify(next));
    prefs.set(next);
    applyAppearance(next);
  } else if (localStorage.getItem('cutroom_prefs')) {
    api('/api/prefs', { method: 'PUT', body: prefs.get() }).catch(() => {});
  }
}

// ---------- the signed-in owner's name and photo, shared by every page ----------
export const me = createStore({ name: '', avatar: null });

// ---------- profile photos ----------
/** Read an image file, crop it to a centred square and shrink it to 256 px. Returns a data: URL. */
export async function squareImage(file, size = 256) {
  if (!/^image\//.test(file?.type || '')) throw new Error('Choose an image file (JPEG, PNG, WebP or HEIC your browser can open)');
  if (file.size > 25 * 1024 * 1024) throw new Error('That image is larger than 25 MB');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Your browser can't open that image. Try a JPEG or PNG."));
      i.src = url;
    });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    let out = c.toDataURL('image/webp', 0.85);
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.86); // Safari can't encode WebP
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function pickImage() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

/** True while a CSS media query matches, e.g. useMedia('(max-width: 1000px)'). */
export function useMedia(query) {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    f();
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}
