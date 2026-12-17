import { useState } from 'preact/hooks';
import { html, useStore, createStore, fmtBytes, cls } from '../lib.js';
import { Icon } from '../icons.js';
import { confirmDialog } from './ui.js';
import { uploadStore, cancelUpload, retryUpload, clearFinished } from '../uploader.js';

// Whether the transfers panel is open. The sidebar's Transfers button opens it.
export const trayOpen = createStore(true);

const ACTIVE = ['queued', 'uploading', 'finishing'];
const isActive = (u) => ACTIVE.includes(u.status);

function timeLeft(bytes, speed) {
  if (!speed || speed < 1 || bytes <= 0) return '';
  const s = bytes / speed;
  if (s < 60) return `${Math.max(1, Math.round(s))}s left`;
  if (s < 3600) return `${Math.round(s / 60)} min left`;
  return `${(s / 3600).toFixed(1)} h left`;
}

/** Overall numbers for everything in the list. */
export function transferTotals(list) {
  const size = list.reduce((n, u) => n + u.size, 0);
  const loaded = list.reduce((n, u) => n + (u.status === 'done' || u.status === 'finishing' ? u.size : u.loaded || 0), 0);
  const speed = list.filter((u) => u.status === 'uploading' && !u.retrying).reduce((n, u) => n + (u.speed || 0), 0);
  return {
    size,
    loaded,
    speed,
    pct: size ? Math.floor((loaded / size) * 100) : 0,
    active: list.filter(isActive).length,
    done: list.filter((u) => u.status === 'done').length,
    failed: list.filter((u) => u.status === 'failed').length,
    left: timeLeft(size - loaded, speed),
  };
}

/** One row per uploaded folder, and one per loose file. */
function rowsOf(list) {
  const rows = new Map();
  for (const u of list) {
    const key = u.batch ? 'b' + u.batch.id : 'u' + u.id;
    if (!rows.has(key)) rows.set(key, { key, name: u.batch ? u.batch.name : u.name, folder: !!u.batch, items: [] });
    rows.get(key).items.push(u);
  }
  return [...rows.values()].map((r) => ({ ...r, ...transferTotals(r.items) }));
}

export function Ring({ pct, size = 22, state }) {
  const r = (size - 4) / 2;
  const c = 2 * Math.PI * r;
  return html`<svg class=${cls('ring', state)} width=${size} height=${size} viewBox=${`0 0 ${size} ${size}`} aria-hidden="true">
    <circle cx=${size / 2} cy=${size / 2} r=${r} class="ring-bg" />
    <circle cx=${size / 2} cy=${size / 2} r=${r} class="ring-fg" stroke-dasharray=${c} stroke-dashoffset=${c * (1 - Math.min(100, Math.max(0, pct)) / 100)}
      transform=${`rotate(-90 ${size / 2} ${size / 2})`} />
  </svg>`;
}

export function UploadTray({ assetHref }) {
  const list = useStore(uploadStore);
  const open = useStore(trayOpen);
  const [expanded, setExpanded] = useState(null);
  if (!list.length) return null;
  const t = transferTotals(list);
  const rows = rowsOf(list);

  const cancelAll = async () => {
    const live = list.filter((u) => isActive(u) || u.status === 'failed');
    if (t.active && !(await confirmDialog({ title: `Cancel ${t.active} upload${t.active === 1 ? '' : 's'}?`, message: 'Files that finished uploading stay. The rest stop now and are not saved.', confirmLabel: 'Cancel uploads', cancelLabel: 'Keep uploading', danger: true })))
      return;
    live.forEach((u) => cancelUpload(u.id));
  };
  const close = () => {
    clearFinished();
    list.filter((u) => u.status === 'failed').forEach((u) => cancelUpload(u.id));
  };

  return html`<section class=${cls('transfers', !open && 'collapsed')} aria-label="Transfers">
    ${open &&
    html`<div class="tr-table" role="table">
      <div class="tr-row tr-headrow" role="row">
        <span role="columnheader">Name</span><span role="columnheader">Files</span><span role="columnheader">Size</span><span role="columnheader">Status</span><span></span>
      </div>
      <div class="tr-body">
        ${rows.map((r) => {
          const state = r.failed ? 'failed' : r.active ? (r.items.some((u) => u.status === 'uploading') ? 'up' : r.items.every((u) => u.status === 'queued') ? 'wait' : 'finishing') : 'done';
          const single = !r.folder && r.items[0];
          return html`<div key=${r.key} class=${cls('tr-item', state, r.folder && 'folder')}>
            <div class="tr-row" role="row" onClick=${r.folder ? () => setExpanded(expanded === r.key ? null : r.key) : undefined}>
              <span class="tr-name" role="cell">
                <${Icon} name=${r.folder ? 'folder' : 'file'} size=${17} />
                ${single && single.status === 'done' && assetHref ? html`<a href=${assetHref(single.assetId)} title=${r.name}>${r.name}</a>` : html`<span title=${r.name}>${r.name}</span>`}
              </span>
              <span role="cell" class="tr-num">${r.folder ? r.items.length.toLocaleString() : '–'}</span>
              <span role="cell" class="tr-num">${fmtBytes(r.size)}</span>
              <span role="cell" class="tr-status">
                ${state === 'failed'
                  ? html`<${Icon} name="alert" size=${16} class="tr-err-icon" /><span class="tr-err" title=${r.items.find((u) => u.status === 'failed')?.error}>${r.folder ? `${r.failed} failed` : 'Failed'}</span>`
                  : state === 'done'
                    ? html`<${Icon} name="checkCircle" size=${18} class="ok" /><span>Done</span>`
                    : state === 'wait'
                      ? html`<${Ring} pct=${0} state="wait" /><span class="muted-text">Waiting</span>`
                      : html`<${Ring} pct=${r.pct} state=${state} /><span class="tr-pct">${state === 'finishing' ? 'Saving' : `${r.pct}%`}</span><${Icon} name="arrowUp" size=${14} class="tr-dir" />`}
              </span>
              <span role="cell" class="tr-act">
                ${state === 'failed' &&
                html`<button class="btn btn-sm btn-quiet" onClick=${(e) => (e.stopPropagation(), r.items.filter((u) => u.status === 'failed').forEach((u) => retryUpload(u.id)))}>Retry</button>`}
                ${state !== 'done' &&
                html`<button class="icon-btn sm" onClick=${(e) => (e.stopPropagation(), r.items.filter((u) => u.status !== 'done').forEach((u) => cancelUpload(u.id)))}
                  aria-label=${`Cancel ${r.name}`} title="Cancel"><${Icon} name="x" size=${14} /></button>`}
              </span>
            </div>
            ${expanded === r.key &&
            html`<div class="tr-files">${r.items.map(
              (u) => html`<div key=${u.id} class=${cls('tr-file', u.status)}>
                <span title=${u.name}>${u.name}</span>
                <span class="muted-text">${u.status === 'failed' ? u.error || 'Failed' : u.status === 'done' ? fmtBytes(u.size) : u.status === 'queued' ? 'Waiting' : u.status === 'finishing' ? 'Saving' : `${Math.floor((u.loaded / u.size) * 100)}%`}</span>
              </div>`
            )}</div>`}
          </div>`;
        })}
      </div>
    </div>`}
    <div class="tr-foot">
      <div class="tr-line"><div style=${`width:${t.pct}%`}></div></div>
      <button class="tr-summary" onClick=${() => trayOpen.set(!open)} aria-expanded=${String(open)} title=${open ? 'Hide transfers' : 'Show transfers'}>
        <span class="tr-foot-icon"><${Icon} name=${t.active ? 'upload' : t.failed ? 'alert' : 'checkCircle'} size=${20} /></span>
        <span class="tr-foot-text">
          <b>${t.active ? `${rows.filter((r) => r.active).length} ${rows.filter((r) => r.active).length === 1 ? 'transfer' : 'transfers'}` : t.failed ? `${t.failed} failed` : 'All uploads done'}${t.speed > 0 ? html`<span class="tr-dot">·</span>${fmtBytes(t.speed)}/s` : ''}</b>
          <small>${fmtBytes(t.loaded)} of ${fmtBytes(t.size)}<span class="tr-dot">·</span>${t.done.toLocaleString()} of ${list.length.toLocaleString()} files${t.left ? html`<span class="tr-dot">·</span>${t.left}` : ''}</small>
        </span>
        <${Icon} name="chevDown" size=${16} class=${cls('tr-chev', !open && 'rot180')} />
      </button>
      ${t.active || t.failed
        ? html`<button class="btn btn-sm" onClick=${cancelAll}>Cancel all</button>`
        : html`<button class="icon-btn sm" onClick=${close} aria-label="Close transfers" title="Close"><${Icon} name="x" size=${16} /></button>`}
    </div>
  </section>`;
}

/** The sidebar's Transfers button: overall percent and a ring while anything is moving. */
export function TransfersButton({ collapsed }) {
  const list = useStore(uploadStore);
  if (!list.length) return null;
  const t = transferTotals(list);
  const state = t.failed && !t.active ? 'failed' : t.active ? 'up' : 'done';
  return html`<button class="side-btn side-transfers" onClick=${() => trayOpen.set(true)} title=${collapsed ? `Transfers ${t.pct}%` : 'Show transfers'}>
    <${Icon} name="transfer" size=${16} /><span class="side-name">Transfers</span>
    <span class="side-tr-pct side-hide-c">${t.failed && !t.active ? `${t.failed} failed` : `${t.pct}%`}</span>
    <${Ring} pct=${state === 'done' ? 100 : t.pct} size=${20} state=${state} />
  </button>`;
}
