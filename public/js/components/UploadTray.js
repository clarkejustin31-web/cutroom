import { useState } from 'preact/hooks';
import { html, useStore, fmtBytes, cls } from '../lib.js';
import { Icon } from '../icons.js';
import { uploadStore, cancelUpload, retryUpload, clearFinished } from '../uploader.js';

function eta(u) {
  if (!u.speed || u.speed < 1) return '';
  const s = (u.size - u.loaded) / u.speed;
  if (s < 60) return `${Math.max(1, Math.round(s))}s left`;
  if (s < 3600) return `${Math.round(s / 60)} min left`;
  return `${(s / 3600).toFixed(1)} h left`;
}

export function UploadTray({ assetHref }) {
  const list = useStore(uploadStore);
  const [collapsed, setCollapsed] = useState(false);
  if (!list.length) return null;
  const active = list.filter((u) => ['queued', 'uploading', 'finishing'].includes(u.status));
  const total = list.reduce((n, u) => n + u.size, 0);
  const loaded = list.reduce((n, u) => n + (u.status === 'done' ? u.size : u.loaded || 0), 0);
  const pct = total ? Math.floor((loaded / total) * 100) : 0;
  const failed = list.filter((u) => u.status === 'failed').length;

  return html`<div class=${cls('upload-tray', collapsed && 'collapsed')}>
    <div class="ut-head" onClick=${() => setCollapsed(!collapsed)}>
      <div>
        <strong>${active.length ? `Uploading ${active.length} ${active.length === 1 ? 'file' : 'files'}` : failed ? `${failed} upload${failed > 1 ? 's' : ''} failed` : 'Uploads complete'}</strong>
        ${active.length > 0 && html`<span class="muted-text"> · ${pct}%</span>`}
      </div>
      <div class="ut-actions">
        <button class="icon-btn sm" aria-label=${collapsed ? 'Expand' : 'Collapse'}><${Icon} name="chevDown" size=${16} class=${collapsed ? 'rot180' : ''} /></button>
        ${!active.length && html`<button class="icon-btn sm" onClick=${(e) => (e.stopPropagation(), clearFinished(), list.filter((u) => u.status === 'failed').forEach((u) => cancelUpload(u.id)))} aria-label="Close"><${Icon} name="x" size=${16} /></button>`}
      </div>
    </div>
    ${active.length > 0 && html`<div class="ut-total"><div style=${`width:${pct}%`}></div></div>`}
    ${!collapsed &&
    html`<div class="ut-list">
      ${list.map(
        (u) => html`<div class=${'ut-item ' + u.status} key=${u.id}>
          <div class="ut-row">
            <span class="ut-name" title=${u.name}>${u.status === 'done' && assetHref ? html`<a href=${assetHref(u.assetId)}>${u.name}</a>` : u.name}</span>
            ${u.status === 'failed'
              ? html`<button class="link-btn" onClick=${() => retryUpload(u.id)}>Retry</button>`
              : u.status !== 'done' && html`<button class="icon-btn sm" onClick=${() => cancelUpload(u.id)} aria-label="Cancel upload"><${Icon} name="x" size=${14} /></button>`}
            ${u.status === 'done' && html`<${Icon} name="checkCircle" size=${16} class="ok" />`}
          </div>
          ${(u.status === 'uploading' || u.status === 'finishing') && html`<div class="ut-bar"><div style=${`width:${(u.loaded / u.size) * 100}%`}></div></div>`}
          <div class="ut-sub">
            ${u.status === 'queued' && 'Waiting…'}
            ${u.status === 'uploading' && (u.retrying ? 'Connection hiccup, retrying…' : `${fmtBytes(u.loaded)} of ${fmtBytes(u.size)}${u.speed ? ` · ${fmtBytes(u.speed)}/s · ${eta(u)}` : ''}`)}
            ${u.status === 'finishing' && 'Finishing up…'}
            ${u.status === 'done' && fmtBytes(u.size)}
            ${u.status === 'failed' && html`<span class="err">${u.error}</span>`}
          </div>
        </div>`
      )}
    </div>`}
  </div>`;
}
