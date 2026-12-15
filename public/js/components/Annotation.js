// Drawing on top of a frame. Shapes are stored in 0..1 coordinates of the picture,
// so they line up at any player size. Line widths are relative to a 1000px-wide frame.
import { useEffect, useRef } from 'preact/hooks';
import { html } from '../lib.js';

export const ANNO_COLORS = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#bf5af2', '#ffffff'];

export function drawShapes(ctx, shapes, w, h) {
  ctx.clearRect(0, 0, w, h);
  const scale = w / 1000;
  for (const s of shapes || []) {
    ctx.strokeStyle = s.c;
    ctx.fillStyle = s.c;
    ctx.lineWidth = Math.max(1.5, s.w * scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,.45)';
    ctx.shadowBlur = 3 * scale + 1;
    const P = s.p.map(([x, y]) => [x * w, y * h]);
    if (!P.length) continue;
    ctx.beginPath();
    if (s.t === 'pen') {
      if (P.length === 1) {
        ctx.arc(P[0][0], P[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.moveTo(P[0][0], P[0][1]);
      for (let i = 1; i < P.length - 1; i++) {
        const mx = (P[i][0] + P[i + 1][0]) / 2;
        const my = (P[i][1] + P[i + 1][1]) / 2;
        ctx.quadraticCurveTo(P[i][0], P[i][1], mx, my);
      }
      ctx.lineTo(P[P.length - 1][0], P[P.length - 1][1]);
      ctx.stroke();
      continue;
    }
    const [a, b] = [P[0], P[P.length - 1]];
    if (s.t === 'rect') {
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    } else if (s.t === 'ellipse') {
      ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2 || 1, Math.abs(b[1] - a[1]) / 2 || 1, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      if (s.t === 'arrow') {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const len = Math.max(10, ctx.lineWidth * 4.2);
        ctx.beginPath();
        ctx.moveTo(b[0], b[1]);
        ctx.lineTo(b[0] - len * Math.cos(ang - 0.45), b[1] - len * Math.sin(ang - 0.45));
        ctx.lineTo(b[0] - len * Math.cos(ang + 0.45), b[1] - len * Math.sin(ang + 0.45));
        ctx.closePath();
        ctx.fill();
      }
    }
  }
}

// rect: { left, top, width, height } of the visible picture inside its container.
export function AnnotationLayer({ rect, shapes, editable, tool, color, onChange }) {
  const canvas = useRef();
  const draft = useRef(null);
  const latest = useRef(shapes);
  latest.current = shapes;

  const paint = () => {
    const c = canvas.current;
    if (!c || !rect) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawShapes(ctx, draft.current ? [...(latest.current || []), draft.current] : latest.current, w, h);
  };
  useEffect(paint, [shapes, rect?.width, rect?.height]);

  if (!rect || (!editable && !shapes?.length)) return null;

  const pt = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const down = (e) => {
    if (!editable || e.button !== 0) return;
    e.preventDefault();
    canvas.current.setPointerCapture(e.pointerId);
    const p = pt(e);
    draft.current = { t: tool, c: color, w: 4, p: [p, p] };
    if (tool === 'pen') draft.current.p = [p];
    paint();
  };
  const move = (e) => {
    if (!draft.current) return;
    const p = pt(e);
    if (draft.current.t === 'pen') {
      const last = draft.current.p[draft.current.p.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.002) draft.current.p.push(p);
    } else draft.current.p[1] = p;
    paint();
  };
  const up = () => {
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    const [a, b] = [d.p[0], d.p[d.p.length - 1]];
    const tiny = d.t !== 'pen' && Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01;
    if (!tiny) onChange([...(latest.current || []), d]);
    else paint();
  };

  return html`<canvas ref=${canvas} class=${'anno-layer' + (editable ? ' editable' : '')}
    style=${`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`}
    onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}></canvas>`;
}
