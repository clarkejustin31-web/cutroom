// The owner's notifications: the bell in the sidebar, the full page and the dashboard panel.
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, api, createStore, useStore, navigate, timeAgo, fullDate, cls, toastError } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Spinner } from './ui.js';

export const notifStore = createStore({ items: null, unread: 0 });
export const setUnread = (n) => notifStore.set((s) => (s.unread === n ? s : { ...s, unread: n }));

export async function refreshNotifications() {
  try {
    notifStore.set(await api('/api/notifications?limit=100'));
  } catch (e) {
    if (e.status === 401) location.reload();
  }
}

async function markRead(body) {
  // Show it at once; the server's count comes back a moment later.
  notifStore.set((s) => ({
    items: s.items?.map((n) => (body.all || body.ids.includes(n.id) ? { ...n, read: true } : n)) || null,
    unread: body.all ? 0 : Math.max(0, s.unread - (s.items?.filter((n) => !n.read && body.ids.includes(n.id)).length || 0)),
  }));
  try {
    const { unread } = await api('/api/notifications/read', { method: 'POST', body });
    setUnread(unread);
  } catch (e) {
    toastError(e);
  }
}
export const markAllRead = () => markRead({ all: true });
const markOne = (n) => !n.read && markRead({ ids: [n.id] });

const KIND_ICON = { comment: 'comment', reply: 'reply', approved: 'checkCircle', changes: 'alert', view: 'eye' };

function Item({ n, onOpen }) {
  const open = (e) => {
    markOne(n);
    onOpen?.();
    if (!n.href) e.preventDefault();
  };
  return html`<li><a class=${cls('notif', !n.read && 'unread')} href=${n.href || '#'} onClick=${open}>
    <span class="notif-av">
      <${Avatar} name=${n.actor} src=${n.actorAvatar} size=${32} />
      <span class=${'notif-kind k-' + n.kind}><${Icon} name=${KIND_ICON[n.kind] || 'bell'} size=${11} /></span>
    </span>
    <span class="notif-main">
      <span class="notif-text"><b>${n.actor}</b> ${n.verb} <b>${n.target}</b>${n.version ? html` <span class="notif-v">V${n.version}</span>` : null}</span>
      ${n.body && html`<span class="notif-body">${n.body}</span>`}
      <span class="notif-meta">${n.projectName ? `${n.projectName} · ` : ''}<span title=${fullDate(n.createdAt)}>${timeAgo(n.createdAt)}</span></span>
    </span>
    ${!n.read && html`<span class="feed-dot" title="Unread"></span>`}
  </a></li>`;
}

export function NotificationList({ items, onOpen, empty }) {
  if (!items) return html`<div class="center-pad"><${Spinner} /></div>`;
  if (!items.length) return empty || html`<div class="dash-empty"><${Icon} name="bell" size=${20} /><p>Nothing yet. You'll see comments, approvals and link visits here.</p></div>`;
  return html`<ul class="notif-list">${items.map((n) => html`<${Item} key=${n.id} n=${n} onOpen=${onOpen} />`)}</ul>`;
}

/** The bell: unread count, and a quick list that opens over the page. */
export function Bell() {
  const s = useStore(notifStore);
  const [pos, setPos] = useState(null);
  const btn = useRef();
  const pop = useRef();
  const close = () => setPos(null);
  useEffect(() => {
    if (!pos) return;
    refreshNotifications();
    const onDown = (e) => !pop.current?.contains(e.target) && !btn.current?.contains(e.target) && close();
    const onKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [!!pos]);
  const toggle = () => {
    if (pos) return close();
    const r = btn.current.getBoundingClientRect();
    const width = Math.min(380, innerWidth - 16);
    setPos({ left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), top: r.bottom + 6, width });
  };
  return html`<div class="bell-wrap">
    <button ref=${btn} class=${cls('icon-btn bell', pos && 'on')} onClick=${toggle} aria-expanded=${!!pos}
      aria-label=${s.unread ? `Notifications, ${s.unread} unread` : 'Notifications'} title="Notifications">
      <${Icon} name="bell" size=${18} />
      ${s.unread > 0 && html`<span class="bell-count">${s.unread > 99 ? '99+' : s.unread}</span>`}
    </button>
    ${pos &&
    html`<div class="notif-pop" ref=${pop} role="dialog" aria-label="Notifications" style=${`left:${pos.left}px;top:${pos.top}px;width:${pos.width}px`}>
      <div class="notif-pop-head">
        <b>Notifications</b>
        <span>
          ${s.unread > 0 && html`<button class="btn btn-quiet btn-sm" onClick=${markAllRead}>Mark all read</button>`}
          <button class="icon-btn sm" title="Notification settings" aria-label="Notification settings" onClick=${() => (close(), navigate('/settings/notifications'))}><${Icon} name="settings" size=${15} /></button>
        </span>
      </div>
      <div class="notif-pop-body"><${NotificationList} items=${s.items?.slice(0, 20)} onOpen=${close} /></div>
      <a class="notif-pop-foot" href="/notifications" onClick=${close}>See all notifications</a>
    </div>`}
  </div>`;
}

const FILTERS = [
  ['all', 'All', () => true],
  ['unread', 'Unread', (n) => !n.read],
  ['comments', 'Comments', (n) => n.kind === 'comment' || n.kind === 'reply'],
  ['decisions', 'Approvals & changes', (n) => n.kind === 'approved' || n.kind === 'changes'],
  ['views', 'Link opened', (n) => n.kind === 'view'],
];

export function NotificationsPage() {
  const s = useStore(notifStore);
  const [filter, setFilter] = useState('all');
  useEffect(() => {
    refreshNotifications();
    const t = setInterval(() => document.visibilityState === 'visible' && refreshNotifications(), 30000);
    return () => clearInterval(t);
  }, []);
  const test = FILTERS.find((f) => f[0] === filter)[2];
  const items = s.items?.filter(test);
  return html`<div class="project">
    <div class="topbar">
      <div class="dash-title"><h1>Notifications</h1><p>${s.unread ? `${s.unread} unread` : 'All caught up'}</p></div>
      <div class="topbar-actions">
        <button class="btn btn-sm" disabled=${!s.unread} onClick=${markAllRead}><${Icon} name="check" size=${15} />Mark all read</button>
        <a class="btn btn-sm btn-quiet" href="/settings/notifications"><${Icon} name="settings" size=${15} />Settings</a>
      </div>
    </div>
    <div class="content notif-page">
      <div class="chips" role="tablist">
        ${FILTERS.map(([k, label]) => html`<button role="tab" aria-selected=${filter === k} class=${cls('chip', filter === k && 'on')} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
      <div class="dash-panel"><${NotificationList} items=${items}
        empty=${filter !== 'all' && html`<p class="muted-text center-pad">Nothing here.</p>`} /></div>
    </div>
  </div>`;
}

/** The dashboard's "Notifications" panel. */
export function NotificationsPanel() {
  const s = useStore(notifStore);
  useEffect(() => {
    refreshNotifications();
  }, []);
  return html`<section class="dash-panel">
    <div class="dash-head"><h2>Notifications</h2>${s.unread > 0 && html`<span class="count">${s.unread}</span>`}<a class="dash-more" href="/notifications">See all</a></div>
    <${NotificationList} items=${s.items?.slice(0, 7)} />
  </section>`;
}
