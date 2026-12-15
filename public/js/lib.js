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
