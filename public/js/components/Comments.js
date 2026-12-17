import { useEffect, useRef, useState } from 'preact/hooks';
import { html, useStore, fmtTC, timeAgo, fullDate, cls, toastError, toast, fmtBytes, fmtDuration, fmtFps } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, openMenu, confirmDialog } from './ui.js';
import { ANNO_COLORS } from './Annotation.js';

const SORTS = { time: 'Timecode', newest: 'Newest', oldest: 'Oldest' };
const FILTERS = { all: 'All', open: 'Open', done: 'Completed' };

export function CommentsPanel(p) {
  const { adapter, version, comments, reload, timed, fps, tcMode, selectedId, onSelect, areaNums = {}, hoverId, setHoverId } = p;
  const [sort, setSort] = useState(() => localStorage.getItem('cutroom_sort') || 'time');
  const [filter, setFilter] = useState('all');
  const [tab, setTab] = useState('comments');
  const [search, setSearch] = useState(null); // null: search box closed
  const listRef = useRef();

  const top = comments.filter((c) => !c.parentId);
  const replies = (id) => comments.filter((c) => c.parentId === id);
  const q = (search || '').trim().toLowerCase();
  const hit = (c) => !q || `${c.authorName} ${c.body}`.toLowerCase().includes(q) || replies(c.id).some((r) => `${r.authorName} ${r.body}`.toLowerCase().includes(q));
  let shown = top.filter((c) => (c.kind === 'event' ? !q : (filter === 'all' || (filter === 'done' ? c.completed : !c.completed)) && hit(c)));
  shown = [...shown].sort((a, b) => {
    if (sort === 'newest') return b.createdAt - a.createdAt;
    if (sort === 'oldest') return a.createdAt - b.createdAt;
    const ta = a.timeIn ?? Infinity;
    const tb = b.timeIn ?? Infinity;
    return ta - tb || a.createdAt - b.createdAt;
  });
  const count = top.filter((c) => c.kind === 'comment').length;
  const open = top.filter((c) => c.kind === 'comment' && !c.completed).length;

  const pick = (title, entries, current, onPick) => (e) =>
    openMenu(e.currentTarget, [{ header: title }, ...Object.entries(entries).map(([k, label]) => ({ label, checked: current === k, onClick: () => onPick(k) }))]);
  const exportMenu = (e) =>
    openMenu(
      e.currentTarget,
      [
        { header: 'Export comments' },
        { label: 'CSV spreadsheet', icon: 'download', onClick: () => adapter.exportComments(version.id, 'csv') },
        { label: 'Text list', icon: 'download', onClick: () => adapter.exportComments(version.id, 'txt') },
        { label: 'Resolve markers (EDL, 01:00:00:00)', icon: 'download', onClick: () => adapter.exportComments(version.id, 'edl', '01:00:00:00') },
        { label: 'Resolve markers (EDL, 00:00:00:00)', icon: 'download', onClick: () => adapter.exportComments(version.id, 'edl', '00:00:00:00') },
      ],
      { align: 'right' }
    );

  return html`<aside class="comments-panel">
    <${VersionNote} adapter=${adapter} version=${version} comments=${comments} reload=${p.reloadAsset} />
    <div class="cp-tabs" role="tablist">
      <button role="tab" aria-selected=${tab === 'comments'} class=${cls(tab === 'comments' && 'on')} onClick=${() => setTab('comments')}>
        ${count ? `${count} ${count === 1 ? 'Comment' : 'Comments'}` : 'Comments'}${count > 0 && open < count ? html`<span class="cp-open">${open} open</span>` : null}</button>
      <button role="tab" aria-selected=${tab === 'info'} class=${cls(tab === 'info' && 'on')} onClick=${() => setTab('info')}>File information</button>
    </div>
    ${tab === 'info'
      ? html`<${FileInfo} version=${version} versionCount=${p.versionCount} fps=${fps} />`
      : html`<div class="cp-tools">
            <button class="btn btn-sm btn-quiet" onClick=${pick('Sort by', SORTS, sort, (k) => (localStorage.setItem('cutroom_sort', k), setSort(k)))}>${SORTS[sort]}<${Icon} name="chevDown" size=${13} /></button>
            ${search !== null
              ? html`<label class="cp-search"><${Icon} name="search" size=${14} /><input autofocus placeholder="Search comments" value=${search}
                  onInput=${(e) => setSearch(e.target.value)} onKeyDown=${(e) => e.key === 'Escape' && (e.stopPropagation(), setSearch(null))} />
                  <button class="icon-btn sm" onClick=${() => setSearch(null)} aria-label="Close search"><${Icon} name="x" size=${14} /></button></label>`
              : html`<span class="cp-spacer"></span><button class="icon-btn sm" onClick=${() => setSearch('')} title="Search comments" aria-label="Search comments"><${Icon} name="search" size=${16} /></button>`}
            ${adapter.role === 'owner' && html`<button class="icon-btn sm" onClick=${exportMenu} title="Export comments" aria-label="Export comments"><${Icon} name="download" size=${16} /></button>`}
            <button class=${cls('btn btn-sm btn-quiet', filter !== 'all' && 'on')} onClick=${pick('Show', FILTERS, filter, setFilter)} title="Which comments to show">${FILTERS[filter]}<${Icon} name="chevDown" size=${13} /></button>
          </div>
          <div class="cp-list" ref=${listRef}>
            ${shown.length === 0 &&
            html`<div class="cp-empty">
              <${Icon} name=${q ? 'search' : 'comment'} size=${28} />
              <p>${q ? `No comments match “${search.trim()}”.` : filter === 'all' ? (adapter.canComment ? 'No comments yet. Pause on a frame and leave the first note.' : 'No comments yet.') : 'Nothing here.'}</p>
              ${!q && filter === 'all' && adapter.canComment && p.canDraw && html`<p class="small">Press <kbd>A</kbd> to mark a spot on the frame and comment right there.</p>`}
            </div>`}
            ${shown.map((c) =>
              c.kind === 'event'
                ? html`<div class="c-event" key=${c.id}><${Icon} name=${c.body.startsWith('approved') ? 'checkCircle' : 'alert'} size=${15} /><span><b>${c.authorName}</b> ${c.body}</span><span class="muted-text">${timeAgo(c.createdAt)}</span></div>`
                : html`<${CommentItem} key=${c.id} c=${c} replies=${replies(c.id)} ...${{ adapter, version, reload, fps, tcMode, timed }}
                    selected=${c.id === selectedId} onSelect=${() => onSelect(c)} areaNum=${areaNums[c.id]}
                    hovered=${c.id === hoverId} onHover=${c.area && setHoverId ? (on) => setHoverId(on ? c.id : null) : null} />`
            )}
          </div>
          ${adapter.canComment ? html`<${Composer} ...${p} />` : html`<div class="cp-readonly">Commenting is turned off for this link.</div>`}`}
  </aside>`;
}

// "Alex uploaded 1d ago" with the note for this version and the faces of everyone who commented.
function VersionNote({ adapter, version, comments, reload }) {
  const who = adapter.uploader();
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState(false);
  const [note, setNote] = useState(version.note || '');
  const canEdit = !!adapter.saveNote;
  const people = [];
  const seen = new Set();
  for (const c of comments) {
    if (c.kind !== 'comment') continue;
    const k = c.isOwner ? 'owner' : c.authorName;
    if (seen.has(k)) continue;
    seen.add(k);
    people.push(c);
  }
  const long = note.length > 180 || note.split('\n').length > 3;
  const save = async (text) => {
    try {
      await adapter.saveNote(version.id, text);
      setNote(text.trim());
      setEditing(false);
      reload?.();
    } catch (e) {
      toastError(e);
    }
  };
  return html`<div class="vnote">
    <div class="vnote-head">
      <${Avatar} name=${who.name} owner src=${who.avatar} size=${22} />
      <span class="vnote-who"><b>${who.name}</b> <span class="muted-text">uploaded ${timeAgo(version.createdAt)}</span></span>
      ${canEdit && !editing && html`<button class="icon-btn sm" onClick=${() => setEditing(true)} title=${note ? 'Edit note' : 'Add a note for reviewers'} aria-label="Edit note"><${Icon} name="pencil" size=${14} /></button>`}
    </div>
    ${editing
      ? html`<${InlineEditor} initial=${note} placeholder="What changed in this version? Reviewers see this note." saveLabel="Save note" allowEmpty onCancel=${() => setEditing(false)} onSave=${save} />`
      : note
        ? html`<div class=${cls('vnote-text', long && !more && 'clamped')}>${note}</div>
            ${long && html`<button class="link-btn vnote-more" onClick=${() => setMore(!more)}>${more ? 'Show less' : 'Show more'}<${Icon} name=${more ? 'minus' : 'plus'} size=${12} /></button>`}`
        : canEdit && html`<button class="link-btn vnote-add" onClick=${() => setEditing(true)}><${Icon} name="plus" size=${13} />Add a note for reviewers</button>`}
    ${people.length > 0 &&
    html`<div class="vnote-people" title=${people.map((c) => c.authorName).join(', ')}>
      ${people.slice(0, 6).map((c) => html`<${Avatar} key=${c.id} name=${c.authorName} owner=${c.isOwner} src=${c.authorAvatar} size=${24} />`)}
      ${people.length > 6 && html`<span class="vnote-more-people">+${people.length - 6}</span>`}
    </div>`}
  </div>`;
}

function FileInfo({ version: v, versionCount, fps }) {
  const kind = { video: 'Video', image: 'Image', audio: 'Audio', pdf: 'PDF', other: 'File' }[v.kind] || 'File';
  const rows = [
    ['Name', v.fileName],
    ['Type', `${kind}${v.mime ? ` (${v.mime})` : ''}`],
    ['Size', fmtBytes(v.size)],
    v.duration && ['Length', fmtDuration(v.duration)],
    v.width && v.height && ['Resolution', `${v.width} × ${v.height}`],
    v.kind === 'video' && ['Frame rate', `${fmtFps(v.fps || fps)} fps${v.fps ? '' : ' (assumed)'}`],
    ['Version', `V${v.number}${versionCount > 1 ? ` of ${versionCount}` : ''}`],
    ['Uploaded', fullDate(v.createdAt)],
    !v.playable && (v.kind === 'video' || v.kind === 'image') && ['Preview', "This format can't be played in a browser. Download it to view."],
  ].filter(Boolean);
  return html`<dl class="file-info">${rows.map(([k, val]) => html`<div key=${k}><dt>${k}</dt><dd title=${val}>${val}</dd></div>`)}</dl>`;
}

function CommentItem({ c, replies, adapter, version, reload, fps, tcMode, timed, selected, onSelect, areaNum, hovered, onHover }) {
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const isOwnerApp = adapter.role === 'owner';

  const menu = (e) => {
    e.stopPropagation();
    openMenu(
      e.currentTarget,
      [
        c.mine && !c.completed && { label: 'Edit', icon: 'pencil', onClick: () => setEditing(true) },
        (c.mine || isOwnerApp) && { label: 'Delete', icon: 'trash', danger: true, onClick: () => remove(c) },
      ],
      { align: 'right' }
    );
  };
  const remove = async (x) => {
    if (!(await confirmDialog({ title: 'Delete comment?', message: 'This removes the comment and its replies.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await adapter.deleteComment(x.id);
      reload();
    } catch (e) {
      toastError(e);
    }
  };
  const like = async (e) => {
    e.stopPropagation();
    try {
      await adapter.likeComment(c.id);
      reload();
    } catch (err) {
      if (err.message !== 'cancelled') toastError(err);
    }
  };
  const toggleDone = async (e) => {
    e.stopPropagation();
    try {
      await adapter.setCompleted(c.id, !c.completed);
      reload();
    } catch (err) {
      toastError(err);
    }
  };

  return html`<div id=${'c-' + c.id} class=${cls('comment', selected && 'selected', hovered && 'hovered', c.completed && 'completed')}
    onClick=${(e) => !e.target.closest('button,textarea,a') && onSelect()}
    onMouseEnter=${onHover && (() => onHover(true))} onMouseLeave=${onHover && (() => onHover(false))}>
    <div class="c-head">
      <${Avatar} name=${c.authorName} owner=${c.isOwner} src=${c.authorAvatar} />
      <div class="c-who">
        <span class="c-name">${c.authorName}${c.isOwner && html`<span class="badge">${isOwnerApp ? 'You' : 'Editor'}</span>`}</span>
        <span class="c-time" title=${fullDate(c.createdAt)}>${timeAgo(c.createdAt)}${c.updatedAt - c.createdAt > 2000 ? ' · edited' : ''}</span>
      </div>
      ${isOwnerApp && html`<button class=${cls('check-btn', c.completed && 'on')} onClick=${toggleDone} title=${c.completed ? 'Mark as open' : 'Mark as done'}><${Icon} name="check" size=${14} /></button>`}
      ${(c.mine || isOwnerApp) && html`<button class="icon-btn sm" onClick=${menu} aria-label="Comment options"><${Icon} name="more" size=${16} /></button>`}
    </div>
    <div class="c-body">
      ${timed && c.timeIn !== null && html`<button class="tc-chip" onClick=${onSelect}>${fmtTC(c.timeIn, fps, tcMode)}${c.timeOut ? html` → ${fmtTC(c.timeOut, fps, tcMode)}` : ''}</button>`}
      ${c.area && areaNum && html`<button class="area-chip" onClick=${onSelect} title=${c.area.w && c.area.h ? 'Points at an area of the frame' : 'Points at a spot on the frame'}><${Icon} name=${c.area.w && c.area.h ? 'select' : 'spot'} size=${12} />${areaNum}</button>`}
      ${c.annotation && html`<span class="anno-chip" title="Has a drawing"><${Icon} name="brush" size=${13} /></span>`}
      ${editing
        ? html`<${InlineEditor} initial=${c.body} onCancel=${() => setEditing(false)} onSave=${async (body) => {
            try {
              await adapter.editComment(c.id, body);
              setEditing(false);
              reload();
            } catch (e) {
              toastError(e);
            }
          }} />`
        : c.body && html`<span class="c-text">${c.body}</span>`}
    </div>
    ${replies.length > 0 &&
    html`<div class="replies">
      ${replies.map(
        (r) => html`<div class="reply" key=${r.id}>
          <${Avatar} name=${r.authorName} size=${20} owner=${r.isOwner} src=${r.authorAvatar} />
          <div class="reply-main">
            <div><span class="c-name">${r.authorName}</span> <span class="c-time">${timeAgo(r.createdAt)}</span>
              ${(r.mine || isOwnerApp) && html`<button class="link-btn" onClick=${() => remove(r)}>Delete</button>`}</div>
            <div class="c-text">${r.body}</div>
          </div>
        </div>`
      )}
    </div>`}
    <div class="c-actions">
    ${adapter.canComment &&
    (replying
      ? html`<${InlineEditor} placeholder="Write a reply…" saveLabel="Reply" onCancel=${() => setReplying(false)} onSave=${async (body) => {
          try {
            if (!(await adapter.ensureIdentity())) return;
            await adapter.addComment(version.id, { body, parentId: c.id });
            setReplying(false);
            reload();
          } catch (e) {
            toastError(e);
          }
        }} />`
      : html`<button class="link-btn reply-btn" onClick=${(e) => (e.stopPropagation(), setReplying(true))}><${Icon} name="reply" size=${13} />Reply</button>`)}
    ${!replying && adapter.likeComment &&
    html`<button class=${cls('link-btn like-btn', c.liked && 'on')} onClick=${like} aria-pressed=${String(!!c.liked)}
      title=${c.likes ? `Liked by ${c.likedBy.join(', ')}` : 'Like'} aria-label=${c.liked ? 'Unlike' : 'Like'}><${Icon} name="thumb" size=${13} />${c.likes > 0 ? c.likes : ''}</button>`}
    </div>
  </div>`;
}

function InlineEditor({ initial = '', placeholder = '', saveLabel = 'Save', onSave, onCancel, allowEmpty = false }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const ref = useRef();
  useEffect(() => ref.current?.focus(), []);
  const save = async () => {
    if ((!v.trim() && !allowEmpty) || busy) return;
    setBusy(true);
    await onSave(v.trim());
    setBusy(false);
  };
  return html`<div class="inline-editor" onClick=${(e) => e.stopPropagation()}>
    <textarea ref=${ref} rows="2" value=${v} placeholder=${placeholder} maxlength="5000" onInput=${(e) => setV(e.target.value)}
      onKeyDown=${(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          save();
        }
        if (e.key === 'Escape') onCancel();
      }}></textarea>
    <div class="ie-actions"><button class="btn btn-sm btn-quiet" onClick=${onCancel}>Cancel</button><button class="btn btn-sm btn-primary" disabled=${(!v.trim() && !allowEmpty) || busy} onClick=${save}>${saveLabel}</button></div>
  </div>`;
}

const TOOLS = [
  ['arrow', 'arrow', 'Arrow'],
  ['rect', 'rect', 'Rectangle'],
  ['ellipse', 'ellipse', 'Ellipse'],
  ['pen', 'brush', 'Freehand'],
];

function Composer({ adapter, version, reload, timed, clock, fps, tcMode, pause, draw, setDraw, startDrawing, rangeIn, setRangeIn, canDraw, areaOn, toggleArea }) {
  const t = useStore(clock);
  const [text, setText] = useState('');
  const [useTime, setUseTime] = useState(true);
  const [busy, setBusy] = useState(false);
  const who = adapter.identity?.();

  const submit = async () => {
    if (busy || (!text.trim() && !draw.shapes.length)) return;
    if (!(await adapter.ensureIdentity())) return;
    setBusy(true);
    try {
      const now = clock.get();
      let timeIn = null;
      let timeOut = null;
      if (timed && useTime) {
        if (rangeIn !== null && Math.abs(now - rangeIn) > 1 / fps) {
          timeIn = Math.min(rangeIn, now);
          timeOut = Math.max(rangeIn, now);
        } else timeIn = now;
      }
      await adapter.addComment(version.id, { body: text.trim(), timeIn, timeOut, annotation: draw.shapes.length ? { shapes: draw.shapes } : null });
      setText('');
      setUseTime(true);
      setRangeIn(null);
      setDraw((d) => ({ ...d, on: false, shapes: [] }));
      await reload();
      if (adapter.role !== 'owner') toast('Comment posted', 'success', 2000);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  const timeLabel = timed && useTime ? (rangeIn !== null ? `${fmtTC(Math.min(rangeIn, t), fps, tcMode)} → ${fmtTC(Math.max(rangeIn, t), fps, tcMode)}` : fmtTC(t, fps, tcMode)) : null;

  return html`<div class="composer">
    ${draw.on &&
    html`<div class="draw-bar">
      ${TOOLS.map(([id, icon, label]) => html`<button class=${cls('tool', draw.tool === id && 'on')} title=${label} onClick=${() => setDraw((d) => ({ ...d, tool: id }))}><${Icon} name=${icon} size=${16} /></button>`)}
      <span class="sep"></span>
      ${ANNO_COLORS.map((c) => html`<button class=${cls('swatch', draw.color === c && 'on')} style=${`background:${c}`} title=${c} onClick=${() => setDraw((d) => ({ ...d, color: c }))}></button>`)}
      <span class="sep"></span>
      <button class="tool" title="Undo" disabled=${!draw.shapes.length} onClick=${() => setDraw((d) => ({ ...d, shapes: d.shapes.slice(0, -1) }))}><${Icon} name="undo" size=${16} /></button>
      <button class="tool" title="Clear drawing" disabled=${!draw.shapes.length} onClick=${() => setDraw((d) => ({ ...d, shapes: [] }))}><${Icon} name="trash" size=${16} /></button>
      <button class="tool" title="Stop drawing" onClick=${() => setDraw((d) => ({ ...d, on: false, shapes: [] }))}><${Icon} name="x" size=${16} /></button>
    </div>`}
    <div class="composer-box">
      <textarea rows="2" value=${text} maxlength="5000" placeholder=${who ? `Leave your comment, ${who.split(' ')[0]}…` : 'Leave your comment…'}
        onFocus=${pause} onInput=${(e) => setText(e.target.value)}
        onKeyDown=${(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}></textarea>
      <div class="composer-actions">
        <div class="ca-left">
          ${timed &&
          html`<button class=${cls('time-toggle', useTime && 'on')} onClick=${() => setUseTime(!useTime)} title=${useTime ? 'Comment is pinned to this time (click to make it general)' : 'Pin comment to the current time'}>
            <${Icon} name="clock" size=${14} />${timeLabel || 'No timecode'}
          </button>
          ${useTime && html`<button class=${cls('tool', rangeIn !== null && 'on')} title=${rangeIn !== null ? 'Clear range' : 'Mark an in-point, then move the playhead to set a range'} onClick=${() => setRangeIn(rangeIn !== null ? null : clock.get())}><${Icon} name="range" size=${16} /></button>`}`}
          ${canDraw && toggleArea && html`<button class=${cls('tool', 'area-tool', areaOn && 'on')} title="Comment on a spot or area of the frame (A)" onClick=${toggleArea}><${Icon} name="select" size=${16} /></button>`}
          ${canDraw && html`<button class=${cls('tool', draw.on && 'on')} title="Draw on the frame" onClick=${() => (draw.on ? setDraw((d) => ({ ...d, on: false, shapes: [] })) : startDrawing())}><${Icon} name="brush" size=${16} /></button>`}
        </div>
        <button class="btn btn-sm btn-primary send" disabled=${busy || (!text.trim() && !draw.shapes.length)} onClick=${submit}>${busy ? '…' : html`<${Icon} name="send" size=${15} />`}</button>
      </div>
    </div>
    <div class="composer-hint">
      <div>Enter to send · Shift+Enter for a new line</div>
      ${(canDraw || timed) && html`<div>${[canDraw && 'A to mark an area on the frame', timed && '← → step frames'].filter(Boolean).join(' · ')}</div>`}
    </div>
  </div>`;
}
