import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { html, fmtBytes, fmtDuration, timeAgo, cls, statusOf, portraitOf } from '../lib.js';
import { Icon } from '../icons.js';
import { StatusPill } from './ui.js';
import { captureDrop } from '../folderUpload.js';
import { retryUpload, cancelUpload } from '../uploader.js';

// Shared across cards: the asset currently being dragged inside the grid.
let draggingAsset = null;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
export const reduceMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Grid of folders and assets.
 * dnd (owner only): { onFilesToFolder(read, folderId), onFilesToAsset(files, asset), onStack(sourceId, target), onMoveToFolder(assetId, folderId) }
 * `read` comes from captureDrop(): call it to get [{ file, dirs }], including dropped folders.
 * selection (owner only): { active, has(id), toggle(asset, event) }. Files get a tick box; while
 * anything is selected, clicking a card selects it instead of opening it.
 * pending (owner only): uploads that will become new cards here. uploads: Map of asset id to a
 * new version on its way. fresh: Set of asset ids that just arrived from an upload.
 */
export function AssetGrid({ folders, assets, folderHref, assetHref, dnd, assetMenu, folderMenu, size = 'm', showVersions = true, selection, pending = [], uploads, fresh }) {
  const ref = useRef(null);
  const keys = [...pending.map((u) => 'u:' + u.id), ...folders.map((f) => 'f:' + f.id), ...assets.map((a) => 'a:' + a.id)];
  useGridMotion(ref, size + '|' + keys.join(','));
  let i = 0;
  return html`<div ref=${ref} class=${cls('grid grid-' + size, selection && 'can-select', selection?.active && 'selecting')}>
    ${pending.map((u) => html`<${PendingCard} key=${'u:' + u.id} u=${u} />`)}
    ${folders.map((f) => html`<${FolderCard} key=${'f:' + f.id} f=${f} i=${i++} href=${folderHref(f.id)} dnd=${dnd} menu=${folderMenu} />`)}
    ${assets.map(
      (a) => html`<${AssetCard} key=${'a:' + a.id} a=${a} i=${i++} href=${assetHref(a.id)} dnd=${dnd} menu=${assetMenu} showVersions=${showVersions}
        selection=${selection} upload=${uploads?.get(a.id)} fresh=${!!fresh?.has(a.id)} />`
    )}
  </div>`;
}

// When cards are added, removed, moved or re-sorted, the others slide to their new places
// instead of jumping (FLIP: measure, then animate from the old spot to the new one).
function useGridMotion(ref, signature) {
  const prev = useRef(null);
  useLayoutEffect(() => {
    const g = ref.current;
    if (!g) return;
    const width = g.clientWidth;
    const pos = new Map();
    for (const el of g.children) if (el.dataset.key) pos.set(el.dataset.key, [el.offsetLeft, el.offsetTop]);
    const was = prev.current;
    prev.current = { pos, width };
    if (!was || was.width !== width || reduceMotion()) return;
    for (const el of g.children) {
      const a = was.pos.get(el.dataset.key);
      const b = pos.get(el.dataset.key);
      if (!a || !b) continue;
      const dx = a[0] - b[0];
      const dy = a[1] - b[1];
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate?.([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  }, [signature]);
}

/** Fades a card out before it leaves the grid. Resolves to the animation: cancel it once the grid has reloaded. */
export async function animateOut(key) {
  const el = document.querySelector(`.grid > [data-key="${CSS.escape(key)}"]`);
  if (!el?.animate || reduceMotion()) return null;
  const anim = el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.9)' }], { duration: 200, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' });
  await anim.finished.catch(() => {});
  return anim;
}

// ---------- file types ----------
const TINT = { video: '#6aa5ff', image: '#4ade80', audio: '#fbbf24', pdf: '#fb7185', other: '#a5b4fc' };
const TYPE_ICON = { video: 'film', image: 'image', audio: 'wave' };
const extOf = (n = '') => (/\.([a-z0-9]{1,5})$/i.exec(n)?.[1] || '').toUpperCase();
const baseName = (n = '') => n.replace(/\.[^.]+$/, '') || n;
export function kindOfFile(name = '', type = '') {
  const t = String(type).toLowerCase();
  const ext = extOf(name).toLowerCase();
  if (t.startsWith('video/') || ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'mxf', 'avi'].includes(ext)) return 'video';
  if (t.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'heic'].includes(ext)) return 'image';
  if (t.startsWith('audio/') || ['wav', 'mp3', 'aac', 'm4a', 'flac', 'aif', 'aiff'].includes(ext)) return 'audio';
  if (t === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'other';
}
function TypeTile({ kind, fileName }) {
  const k = TINT[kind] ? kind : 'other';
  return html`<div class="type-tile" style=${`--t:${TINT[k]}`}>
    ${TYPE_ICON[k] ? html`<${Icon} name=${TYPE_ICON[k]} size=${28} />` : html`<b>${extOf(fileName) || 'FILE'}</b>`}
  </div>`;
}
const PlayBtn = () => html`<span class="play-btn" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M8.5 5.8v12.4a.8.8 0 0 0 1.2.7l9.9-6.2a.8.8 0 0 0 0-1.4L9.7 5.1a.8.8 0 0 0-1.2.7z" fill="currentColor"/></svg></span>`;
// At most 32 bars so each stays wide enough to see; neighbouring values merge, keeping the louder one.
const barsOf = (peaks, n = 32) => {
  if (peaks.length <= n) return peaks;
  return Array.from({ length: n }, (_, i) => Math.max(...peaks.slice(Math.floor((i * peaks.length) / n), Math.floor(((i + 1) * peaks.length) / n))));
};
const Waveform = ({ peaks }) =>
  html`<div class="wave" aria-hidden="true">${barsOf(peaks).map((p, j) => html`<i style=${`--h:${Math.max(8, p)}%;--j:${j}`}></i>`)}</div>`;

// ---------- an upload on its way: a small type tile that grows into a card ----------
function PendingCard({ u }) {
  const pct = u.size ? Math.floor((u.loaded / u.size) * 100) : 0;
  const failed = u.status === 'failed';
  const processing = u.status === 'finishing' || u.status === 'done';
  const label = failed
    ? u.error || 'Upload failed'
    : u.status === 'queued'
      ? 'Waiting…'
      : processing
        ? 'Processing…'
        : u.retrying
          ? 'Reconnecting…'
          : `${pct}% · ${fmtBytes(u.loaded)} of ${fmtBytes(u.size)}`;
  return html`<div class=${cls('card pending-card', failed && 'failed', processing && 'processing')} data-key=${'u:' + u.id}>
    <div class="thumb pending-thumb">
      <${TypeTile} kind=${kindOfFile(u.name, u.file?.type)} fileName=${u.name} />
      ${!failed && html`<div class="pending-bar"><div style=${`width:${processing ? 100 : pct}%`}></div></div>`}
    </div>
    <div class="card-info">
      <div class="card-title"><span title=${u.name}>${baseName(u.name)}</span></div>
      <div class="card-meta">
        <span class=${cls('pending-label', failed && 'err')} title=${label}>${label}</span>
        ${failed
          ? html`<span class="pending-actions"><button class="link-btn" onClick=${() => retryUpload(u.id)}>Retry</button><button class="link-btn" onClick=${() => cancelUpload(u.id)}>Remove</button></span>`
          : !processing && html`<button class="icon-btn sm" onClick=${() => cancelUpload(u.id)} aria-label="Cancel upload" title="Cancel upload"><${Icon} name="x" size=${14} /></button>`}
      </div>
    </div>
  </div>`;
}

function useDropTarget(accept) {
  const [over, setOver] = useState(null);
  const depth = useRef(0);
  const props = accept
    ? {
        onDragEnter: (e) => {
          const kind = accept(e);
          if (!kind) return;
          e.preventDefault();
          depth.current++;
          setOver(kind);
        },
        onDragOver: (e) => {
          const kind = accept(e);
          if (!kind) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = kind === 'files' ? 'copy' : 'move';
        },
        onDragLeave: (e) => {
          if (!accept(e)) return;
          depth.current = Math.max(0, depth.current - 1);
          if (!depth.current) setOver(null);
        },
      }
    : {};
  const reset = () => {
    depth.current = 0;
    setOver(null);
  };
  return [over, props, reset];
}

// A folder shows its newest thumbnails as a mosaic: one large, the rest stacked on the right,
// and a "+N" tile for everything not shown.
function Mosaic({ covers, itemCount }) {
  const more = itemCount - covers.length;
  const side = covers.slice(1, 3).map((src) => ({ src }));
  if (more > 0) side.push({ more });
  return html`<div class=${cls('mosaic', side.length > 0 && 'has-side')}>
    <img class="m-main" src=${covers[0]} alt="" loading="lazy" draggable="false" />
    ${side.length > 0 &&
    html`<div class="m-side">${side.map((t) => (t.more ? html`<div class="m-more">+${t.more}</div>` : html`<img src=${t.src} alt="" loading="lazy" draggable="false" />`))}</div>`}
  </div>`;
}

function FolderCard({ f, i, href, dnd, menu }) {
  const [over, dropProps, reset] = useDropTarget(dnd && ((e) => (hasFiles(e) ? 'files' : draggingAsset ? 'asset' : null)));
  const onDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    reset();
    if (hasFiles(e)) dnd.onFilesToFolder(captureDrop(e.dataTransfer), f.id);
    else if (draggingAsset) dnd.onMoveToFolder(draggingAsset.id, f.id);
  };
  const covers = f.covers || (f.cover ? [f.cover] : []);
  return html`<a class=${cls('card folder-card', over && 'drop-over')} href=${href} data-key=${'f:' + f.id} style=${`--i:${Math.min(i, 12)}`}
    ...${dropProps} onDrop=${dnd ? onDrop : undefined}
    onContextMenu=${menu ? (e) => (e.preventDefault(), menu(e, f, { x: e.clientX, y: e.clientY })) : undefined}>
    <div class="thumb folder-thumb">
      ${covers.length ? html`<${Mosaic} covers=${covers} itemCount=${f.itemCount} />` : html`<div class="folder-glyph"><${Icon} name="folder" size=${38} /></div>`}
      ${over && html`<div class="drop-label">${over === 'files' ? 'Upload into folder' : 'Move into folder'}</div>`}
    </div>
    <div class="card-info">
      <div class="card-title"><${Icon} name="folder" size=${15} /><span>${f.name}</span></div>
      <div class="card-meta">${f.itemCount} ${f.itemCount === 1 ? 'item' : 'items'}</div>
    </div>
    ${menu && html`<button class="card-menu icon-btn sm" onClick=${(e) => (e.preventDefault(), e.stopPropagation(), menu(e, f))} aria-label="Folder options"><${Icon} name="more" size=${16} /></button>`}
  </a>`;
}

function UploadOverlay({ u }) {
  const pct = u.size ? Math.floor((u.loaded / u.size) * 100) : 0;
  const label = u.status === 'queued' ? 'New version waiting…' : u.status === 'finishing' ? 'Processing new version…' : `Uploading new version · ${pct}%`;
  return html`<div class="card-upload"><span>${label}</span><div class="pending-bar"><div style=${`width:${u.status === 'finishing' ? 100 : pct}%`}></div></div></div>`;
}

function AssetCard({ a, i, href, dnd, menu, showVersions, selection, upload, fresh }) {
  const v = a.current;
  const [frame, setFrame] = useState(-1);
  const [over, dropProps, reset] = useDropTarget(dnd && ((e) => (hasFiles(e) ? 'files' : draggingAsset && draggingAsset.id !== a.id ? 'asset' : null)));
  const onDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    reset();
    if (hasFiles(e)) dnd.onFilesToAsset(e.dataTransfer.files, a);
    else if (draggingAsset && draggingAsset.id !== a.id) dnd.onStack(draggingAsset, a);
  };
  const scrub = (e) => {
    if (!v.filmstrip || !v.filmstripFrames) return;
    const r = e.currentTarget.getBoundingClientRect();
    setFrame(Math.min(v.filmstripFrames - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * v.filmstripFrames))));
  };
  const stacked = showVersions && a.versionCount > 1;
  const selected = !!selection?.has(a.id);
  const onClick = selection
    ? (e) => {
        if (!selection.active && !e.shiftKey) return; // a normal click opens the file
        e.preventDefault();
        selection.toggle(a, e);
      }
    : undefined;
  const audio = v.kind === 'audio';
  const wave = audio && !v.thumb && v.peaks?.length > 0;
  const canPlay = v.playable && (v.kind === 'video' || audio);
  const st = statusOf(a.status);
  // A vertical picture sits in its own portrait window over a blurred copy of itself.
  const tall = (v.kind === 'video' || v.kind === 'image') && v.thumb ? portraitOf(v.width, v.height) : null;
  const strip = frame >= 0 &&
    html`<div class="filmstrip" style=${`background-image:url(${v.filmstrip});background-size:${v.filmstripFrames * 100}% 100%;background-position:${v.filmstripFrames > 1 ? (frame / (v.filmstripFrames - 1)) * 100 : 0}% 0`}>
      <div class="scrub-line" style=${`left:${((frame + 0.5) / v.filmstripFrames) * 100}%`}></div>
    </div>`;
  return html`<a class=${cls('card asset-card', stacked && 'stacked', over && 'drop-over', selected && 'selected', fresh && 'fresh')} href=${href} draggable=${!!dnd} onClick=${onClick}
    data-key=${'a:' + a.id} style=${`--i:${Math.min(i, 12)}`} aria-selected=${selection ? String(selected) : undefined}
    onDragStart=${dnd ? (e) => {
      draggingAsset = a;
      window.__cutroomDragAsset = a.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', a.name);
    } : undefined}
    onDragEnd=${() => ((draggingAsset = null), (window.__cutroomDragAsset = null))}
    ...${dropProps} onDrop=${dnd ? onDrop : undefined}
    onContextMenu=${menu ? (e) => (e.preventDefault(), menu(e, a, { x: e.clientX, y: e.clientY })) : undefined}>
    <div class=${cls('thumb', audio && 'audio-thumb', wave && 'has-wave', tall && 'tall-thumb')} onMouseMove=${scrub} onMouseLeave=${() => setFrame(-1)}>
      ${tall
        ? html`<div class="thumb-ambient" style=${`background-image:url(${v.thumb})`}></div>
            <div class="v-window" style=${`aspect-ratio:${tall.ratio}`}><img src=${v.thumb} alt="" loading="lazy" draggable="false" />${strip}</div>`
        : v.thumb ? html`<img src=${v.thumb} alt="" loading="lazy" draggable="false" />` : wave ? html`<${Waveform} peaks=${v.peaks} />` : html`<${TypeTile} kind=${v.kind} fileName=${v.fileName} />`}
      ${!tall && strip}
      ${tall && v.playable && html`<span class="badge-ratio" title="Vertical">${tall.label}</span>`}
      <div class="thumb-tl">
        ${selection &&
        html`<button type="button" class=${cls('card-check', selected && 'on')} role="checkbox" aria-checked=${String(selected)} aria-label=${`Select ${a.name}`}
          onClick=${(e) => (e.preventDefault(), e.stopPropagation(), selection.toggle(a, e))}>${selected && html`<${Icon} name="check" size=${14} />`}</button>`}
        ${a.unseenCount > 0 && html`<span class="chip chip-new" title=${`${a.unseenCount} new from reviewers`}>${a.unseenCount} new</span>`}
      </div>
      <div class="thumb-tr">
        ${a.status !== 'none' && html`<span class="chip status-chip" style=${`--c:${st.color}`} title=${st.label}><i></i><span>${st.label}</span></span>`}
        ${stacked && html`<span class="chip" title=${`Version ${v.number} of ${a.versionCount}`}>v${v.number}</span>`}
      </div>
      ${canPlay && html`<${PlayBtn} />`}
      ${v.duration ? html`<span class="badge-duration">${fmtDuration(v.duration)}</span>` : null}
      ${!v.playable && (v.kind === 'video' || v.kind === 'image') && html`<span class="badge-warn" title="Browsers can't preview this format"><${Icon} name="alert" size=${12} /></span>`}
      ${upload && html`<${UploadOverlay} u=${upload} />`}
      ${over && html`<div class="drop-label">${over === 'files' ? 'Upload as new version' : 'Stack as new version'}</div>`}
    </div>
    <div class="card-info">
      <div class="card-title"><span title=${a.name}>${a.name}</span></div>
      <div class="card-meta">
        <span>${fmtBytes(v.size)} · ${timeAgo(a.updatedAt)}</span>
        ${a.commentCount > 0 && html`<span class="meta-comments"><${Icon} name="comment" size=${13} />${a.commentCount}</span>`}
      </div>
      ${a.status !== 'none' && html`<div class="card-status"><${StatusPill} status=${a.status} small /></div>`}
    </div>
    ${menu && html`<button class="card-menu icon-btn sm" onClick=${(e) => (e.preventDefault(), e.stopPropagation(), menu(e, a))} aria-label="Asset options"><${Icon} name="more" size=${16} /></button>`}
  </a>`;
}

export function sortItems(list, sort) {
  const by = {
    newest: (a, b) => b.createdAt - a.createdAt,
    oldest: (a, b) => a.createdAt - b.createdAt,
    updated: (a, b) => b.updatedAt - a.updatedAt,
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  }[sort];
  return by ? [...list].sort(by) : list;
}
export const SORT_LABELS = { newest: 'Date added', updated: 'Last activity', name: 'Name', oldest: 'Oldest first' };

/** Whole-area drop zone for files and folders from the desktop. onDrop gets a reader from captureDrop(). */
export function useFileDrop(onFiles) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  return [
    active,
    onFiles
      ? {
          onDragEnter: (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            depth.current++;
            setActive(true);
          },
          onDragOver: (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          },
          onDragLeave: (e) => {
            if (!hasFiles(e)) return;
            depth.current = Math.max(0, depth.current - 1);
            if (!depth.current) setActive(false);
          },
          onDrop: (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            depth.current = 0;
            setActive(false);
            onFiles(captureDrop(e.dataTransfer));
          },
        }
      : {},
  ];
}
