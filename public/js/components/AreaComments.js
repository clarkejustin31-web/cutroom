// Comments pinned to a spot or a box on the frame, like sticky notes in Miro.
// Areas are stored in 0..1 coordinates of the picture: {x, y, w, h}; w = h = 0 is a pin.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { html, useStore, fmtTC, cls, toastError, toast } from '../lib.js';
import { Icon } from '../icons.js';

const isPin = (a) => !a.w || !a.h;

// Number area comments in timecode order, so the marker on the frame and the
// chip in the comment list show the same number.
export function areaNumbers(comments) {
  const top = comments
    .filter((c) => !c.parentId && c.kind === 'comment' && c.area)
    .sort((a, b) => (a.timeIn ?? Infinity) - (b.timeIn ?? Infinity) || a.createdAt - b.createdAt);
  return Object.fromEntries(top.map((c, i) => [c.id, i + 1]));
}

const boxStyle = (rect) => `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
const areaStyle = (a) =>
  isPin(a) ? `left:${a.x * 100}%;top:${a.y * 100}%` : `left:${a.x * 100}%;top:${a.y * 100}%;width:${a.w * 100}%;height:${a.h * 100}%`;

// Drag to draw a box, or click to drop a pin.
export function AreaPicker({ rect, draft, onDraft }) {
  const layer = useRef();
  const start = useRef(null);
  const [live, setLive] = useState(null);
  if (!rect) return null;

  const pt = (e) => {
    const r = layer.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const toArea = ([ax, ay], [bx, by]) => ({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });
  const down = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    layer.current.setPointerCapture(e.pointerId);
    start.current = pt(e);
    setLive({ x: start.current[0], y: start.current[1], w: 0, h: 0 });
  };
  const move = (e) => start.current && setLive(toArea(start.current, pt(e)));
  const up = (e) => {
    if (!start.current) return;
    const a = toArea(start.current, pt(e));
    const [x, y] = start.current;
    start.current = null;
    setLive(null);
    // A short drag is a click: drop a pin where it started.
    onDraft(a.w < 0.012 || a.h < 0.012 ? { x, y, w: 0, h: 0 } : a);
  };
  const shown = live || draft;

  return html`<div ref=${layer} class="area-picker" style=${boxStyle(rect)} onClick=${(e) => e.stopPropagation()}
    onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${() => ((start.current = null), setLive(null))}>
    ${shown &&
    (isPin(shown) && !live
      ? html`<div class="area-mark pin draft" style=${areaStyle(shown)}><span class="area-num"><${Icon} name="plus" size=${13} /></span></div>`
      : html`<div class="area-box draft" style=${areaStyle(shown)}></div>`)}
  </div>`;
}

// Numbered markers for comments that point at a part of the frame.
export function AreaMarkers({ rect, comments, nums, clock, fps, timed, playing, selectedId, hoverId, setHoverId, onSelect, dim }) {
  const t = useStore(clock);
  if (!rect) return null;
  const half = 0.5 / (fps || 24);
  const atFrame = (c) => c.timeIn !== null && t >= c.timeIn - half && t <= (c.timeOut ?? c.timeIn) + half;
  // Show the selected comment's marker, and while paused every marker on this frame.
  // Hovering a comment in the list only highlights a marker that is already on screen,
  // so a marker never appears over a frame it wasn't made on.
  const shown = comments.filter((c) => {
    if (!nums[c.id]) return false;
    if (c.id === selectedId) return true;
    if (playing) return false;
    return timed ? atFrame(c) : true;
  });
  if (!shown.length) return null;

  return html`<div class=${cls('area-layer', dim && 'dim')} style=${boxStyle(rect)}>
    ${shown.map((c) => {
      const a = c.area;
      const state = cls(c.id === selectedId && 'selected', c.id === hoverId && 'hover', c.completed && 'done');
      const pick = (e) => (e.stopPropagation(), onSelect(c));
      const hover = { onMouseEnter: () => setHoverId(c.id), onMouseLeave: () => setHoverId(null) };
      const tip = html`<span class="area-tip"><b>${c.authorName}</b>${c.body}</span>`;
      return isPin(a)
        ? html`<button key=${c.id} class=${cls('area-mark pin', state)} style=${areaStyle(a)} onClick=${pick} ...${hover}
            aria-label=${`Comment ${nums[c.id]} by ${c.authorName}`}><span class="area-num">${nums[c.id]}</span>${tip}</button>`
        : html`<div key=${c.id} class=${cls('area-box', state)} style=${areaStyle(a)}>
            <button class="area-mark corner" onClick=${pick} ...${hover} aria-label=${`Comment ${nums[c.id]} by ${c.authorName}`}>
              <span class="area-num">${nums[c.id]}</span>${tip}
            </button>
          </div>`;
    })}
  </div>`;
}

const POP_W = 300;
const POP_H = 168;

// The comment box that opens next to a freshly marked area.
export function AreaComposer({ adapter, version, rect, draft, timed, clock, fps, tcMode, rangeIn, onCancel, onPosted }) {
  const t = useStore(clock);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef();
  // Focus as soon as the box is in the page, so typing right after the click lands here.
  useLayoutEffect(() => ref.current?.focus(), [draft]);
  if (!rect || !draft) return null;

  // Place the box beside the area, flipping or dropping below it when there's no room.
  const boxW = rect.left * 2 + rect.width;
  const boxH = rect.top * 2 + rect.height;
  const w = Math.min(POP_W, boxW - 16);
  const ax = rect.left + draft.x * rect.width;
  const ay = rect.top + draft.y * rect.height;
  const aw = draft.w * rect.width;
  const ah = draft.h * rect.height;
  const gap = isPin(draft) ? 20 : 12;
  let left = ax + aw + gap;
  let top = Math.min(Math.max(8, ay - (isPin(draft) ? 30 : 0)), boxH - POP_H - 8);
  if (left + w > boxW - 8) left = ax - gap - w;
  if (left < 8) {
    left = Math.min(Math.max(8, ax + aw / 2 - w / 2), boxW - w - 8);
    top = ay + ah + gap + POP_H < boxH ? ay + ah + gap : Math.max(8, ay - (isPin(draft) ? 36 : gap) - POP_H);
  }

  const range = timed && rangeIn !== null && Math.abs(t - rangeIn) > 1 / fps;
  const submit = async () => {
    if (busy || !text.trim()) return;
    if (!(await adapter.ensureIdentity())) return;
    setBusy(true);
    try {
      const now = clock.get();
      const timeIn = !timed ? null : range ? Math.min(rangeIn, now) : now;
      const timeOut = range ? Math.max(rangeIn, now) : null;
      const res = await adapter.addComment(version.id, { body: text.trim(), timeIn, timeOut, area: draft });
      if (adapter.role !== 'owner') toast('Comment posted', 'success', 2000);
      await onPosted(res?.id);
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };

  return html`<div class="area-pop" style=${`left:${left}px;top:${top}px;width:${w}px`} onClick=${(e) => e.stopPropagation()} onPointerDown=${(e) => e.stopPropagation()}>
    <div class="area-pop-head">
      <${Icon} name=${isPin(draft) ? 'spot' : 'select'} size=${14} />
      <span>${isPin(draft) ? 'Comment on this spot' : 'Comment on this area'}</span>
      ${timed && html`<span class="area-pop-tc">${range ? `${fmtTC(Math.min(rangeIn, t), fps, tcMode)} → ${fmtTC(Math.max(rangeIn, t), fps, tcMode)}` : fmtTC(t, fps, tcMode)}</span>`}
    </div>
    <textarea ref=${ref} rows="3" maxlength="5000" value=${text} placeholder="What should change here?"
      onInput=${(e) => setText(e.target.value)}
      onKeyDown=${(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}></textarea>
    <div class="area-pop-actions">
      <span class="muted-text small">Enter to post</span>
      <button class="btn btn-sm btn-quiet" onClick=${onCancel}>Cancel</button>
      <button class="btn btn-sm btn-primary" disabled=${busy || !text.trim()} onClick=${submit}>${busy ? 'Posting…' : 'Post'}</button>
    </div>
  </div>`;
}
