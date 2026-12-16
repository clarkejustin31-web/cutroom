import { useRef, useState } from 'preact/hooks';
import { html, fmtBytes, fmtDuration, timeAgo, cls } from '../lib.js';
import { Icon } from '../icons.js';
import { StatusPill, kindIcon } from './ui.js';
import { captureDrop } from '../folderUpload.js';

// Shared across cards: the asset currently being dragged inside the grid.
let draggingAsset = null;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

/**
 * Grid of folders and assets.
 * dnd (owner only): { onFilesToFolder(read, folderId), onFilesToAsset(files, asset), onStack(sourceId, target), onMoveToFolder(assetId, folderId) }
 * `read` comes from captureDrop(): call it to get [{ file, dirs }], including dropped folders.
 * selection (owner only): { active, has(id), toggle(asset, event) }. Files get a tick box; while
 * anything is selected, clicking a card selects it instead of opening it.
 */
export function AssetGrid({ folders, assets, folderHref, assetHref, dnd, assetMenu, folderMenu, size = 'm', showVersions = true, selection }) {
  return html`<div class=${cls('grid grid-' + size, selection && 'can-select', selection?.active && 'selecting')}>
    ${folders.map((f) => html`<${FolderCard} key=${f.id} f=${f} href=${folderHref(f.id)} dnd=${dnd} menu=${folderMenu} />`)}
    ${assets.map((a) => html`<${AssetCard} key=${a.id} a=${a} href=${assetHref(a.id)} dnd=${dnd} menu=${assetMenu} showVersions=${showVersions} selection=${selection} />`)}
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

function FolderCard({ f, href, dnd, menu }) {
  const [over, dropProps, reset] = useDropTarget(dnd && ((e) => (hasFiles(e) ? 'files' : draggingAsset ? 'asset' : null)));
  const onDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    reset();
    if (hasFiles(e)) dnd.onFilesToFolder(captureDrop(e.dataTransfer), f.id);
    else if (draggingAsset) dnd.onMoveToFolder(draggingAsset.id, f.id);
  };
  return html`<a class=${cls('card folder-card', over && 'drop-over')} href=${href} ...${dropProps} onDrop=${dnd ? onDrop : undefined}
    onContextMenu=${menu ? (e) => (e.preventDefault(), menu(e, f, { x: e.clientX, y: e.clientY })) : undefined}>
    <div class="thumb folder-thumb">
      ${f.cover ? html`<img src=${f.cover} alt="" loading="lazy" />` : null}
      <div class="folder-glyph"><${Icon} name="folder" size=${38} /></div>
      ${over && html`<div class="drop-label">${over === 'files' ? 'Upload into folder' : 'Move into folder'}</div>`}
    </div>
    <div class="card-info">
      <div class="card-title"><${Icon} name="folder" size=${15} /><span>${f.name}</span></div>
      <div class="card-meta">${f.itemCount} ${f.itemCount === 1 ? 'item' : 'items'}</div>
    </div>
    ${menu && html`<button class="card-menu icon-btn sm" onClick=${(e) => (e.preventDefault(), e.stopPropagation(), menu(e, f))} aria-label="Folder options"><${Icon} name="more" size=${16} /></button>`}
  </a>`;
}

function AssetCard({ a, href, dnd, menu, showVersions, selection }) {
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
  return html`<a class=${cls('card asset-card', stacked && 'stacked', over && 'drop-over', selected && 'selected')} href=${href} draggable=${!!dnd} onClick=${onClick}
    aria-selected=${selection ? String(selected) : undefined}
    onDragStart=${dnd ? (e) => {
      draggingAsset = a;
      window.__cutroomDragAsset = a.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', a.name);
    } : undefined}
    onDragEnd=${() => ((draggingAsset = null), (window.__cutroomDragAsset = null))}
    ...${dropProps} onDrop=${dnd ? onDrop : undefined}
    onContextMenu=${menu ? (e) => (e.preventDefault(), menu(e, a, { x: e.clientX, y: e.clientY })) : undefined}>
    <div class="thumb" onMouseMove=${scrub} onMouseLeave=${() => setFrame(-1)}>
      ${selection &&
      html`<button type="button" class=${cls('card-check', selected && 'on')} role="checkbox" aria-checked=${String(selected)} aria-label=${`Select ${a.name}`}
        onClick=${(e) => (e.preventDefault(), e.stopPropagation(), selection.toggle(a, e))}>${selected && html`<${Icon} name="check" size=${14} />`}</button>`}
      ${v.thumb ? html`<img src=${v.thumb} alt="" loading="lazy" draggable="false" />` : html`<div class="thumb-icon"><${Icon} name=${kindIcon(v.kind)} size=${34} /></div>`}
      ${frame >= 0 &&
      html`<div class="filmstrip" style=${`background-image:url(${v.filmstrip});background-size:${v.filmstripFrames * 100}% 100%;background-position:${v.filmstripFrames > 1 ? (frame / (v.filmstripFrames - 1)) * 100 : 0}% 0`}>
        <div class="scrub-line" style=${`left:${((frame + 0.5) / v.filmstripFrames) * 100}%`}></div>
      </div>`}
      ${stacked && html`<span class="badge-version"><${Icon} name="layers" size=${12} />V${v.number}</span>`}
      ${a.unseenCount > 0 && html`<span class="badge-new" title=${`${a.unseenCount} new from reviewers`}>${a.unseenCount} new</span>`}
      ${v.duration ? html`<span class="badge-duration">${fmtDuration(v.duration)}</span>` : null}
      ${!v.playable && (v.kind === 'video' || v.kind === 'image') && html`<span class="badge-warn" title="Browsers can't preview this format"><${Icon} name="alert" size=${12} /></span>`}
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
