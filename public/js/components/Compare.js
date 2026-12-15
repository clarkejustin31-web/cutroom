import { useEffect, useRef, useState } from 'preact/hooks';
import { html, fmtTC, frameOf, clamp, navigate, isTyping, cls } from '../lib.js';
import { Icon } from '../icons.js';
import { Spinner, openMenu, EmptyState } from './ui.js';

// Two versions side by side with one transport. The left player is the master clock.
export function ComparePage({ adapter, assetId, a, b }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    adapter.getAsset(assetId).then(setData).catch(setError);
  }, [assetId]);
  if (error) return html`<div class="page-center"><${EmptyState} icon="alert" title="Couldn't load versions"><p>${error.message}</p></${EmptyState}></div>`;
  if (!data) return html`<div class="page-center"><${Spinner} size=${32} /></div>`;
  const vs = data.versions;
  const left = vs.find((v) => v.id === a) || vs[Math.max(0, vs.length - 2)];
  const right = vs.find((v) => v.id === b) || vs[vs.length - 1];
  return html`<${CompareView} key=${left.id + right.id} adapter=${adapter} data=${data} left=${left} right=${right} />`;
}

function CompareView({ adapter, data, left, right }) {
  const L = useRef();
  const R = useRef();
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(Math.max(left.duration || 0, right.duration || 0));
  const [playing, setPlaying] = useState(false);
  const [audio, setAudio] = useState('left');
  const fps = left.fps || 24;
  const isVideo = left.kind === 'video' && right.kind === 'video';
  const vs = data.versions;

  useEffect(() => {
    if (!isVideo) return;
    const l = L.current;
    const r = R.current;
    let raf = 0;
    const loop = () => {
      setT(l.currentTime);
      if (!l.paused && Math.abs(r.currentTime - l.currentTime) > 0.12 && l.currentTime < r.duration) r.currentTime = l.currentTime;
      if (!l.paused) raf = requestAnimationFrame(loop);
    };
    const onPlay = () => {
      setPlaying(true);
      r.play().catch(() => {});
      raf = requestAnimationFrame(loop);
    };
    const onPause = () => {
      setPlaying(false);
      r.pause();
      r.currentTime = Math.min(l.currentTime, r.duration || l.currentTime);
      setT(l.currentTime);
    };
    const onMeta = () => setDur(Math.max(l.duration || 0, r.duration || 0));
    l.addEventListener('play', onPlay);
    l.addEventListener('pause', onPause);
    l.addEventListener('ended', onPause);
    l.addEventListener('seeked', () => setT(l.currentTime));
    l.addEventListener('loadedmetadata', onMeta);
    r.addEventListener('loadedmetadata', onMeta);
    return () => {
      cancelAnimationFrame(raf);
      l.removeEventListener('play', onPlay);
      l.removeEventListener('pause', onPause);
      l.removeEventListener('ended', onPause);
      l.removeEventListener('loadedmetadata', onMeta);
      r.removeEventListener('loadedmetadata', onMeta);
    };
  }, []);
  useEffect(() => {
    if (!isVideo) return;
    L.current.muted = audio !== 'left';
    R.current.muted = audio !== 'right';
  }, [audio]);

  const seek = (x) => {
    const v = clamp(x, 0, dur);
    L.current.currentTime = Math.min(v, L.current.duration || v);
    R.current.currentTime = Math.min(v, R.current.duration || v);
    setT(v);
  };
  const toggle = () => (L.current.paused ? L.current.play().catch(() => {}) : L.current.pause());
  const step = (n) => {
    L.current.pause();
    seek((frameOf(L.current.currentTime, fps) + n + 0.5) / fps);
  };
  useEffect(() => {
    if (!isVideo) return;
    const onKey = (e) => {
      if (isTyping(e)) return;
      if (e.key === ' ') (e.preventDefault(), toggle());
      if (e.key === 'ArrowLeft') (e.preventDefault(), step(-1));
      if (e.key === 'ArrowRight') (e.preventDefault(), step(1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pick = (e, side) =>
    openMenu(
      e.currentTarget,
      [...vs].reverse().map((v) => ({
        label: `V${v.number} · ${v.fileName}`,
        checked: v.id === (side === 'left' ? left.id : right.id),
        onClick: () => navigate(adapter.compareHref(data.asset.id, side === 'left' ? v.id : left.id, side === 'right' ? v.id : right.id), { replace: true }),
      }))
    );

  const pane = (v, ref, side) => html`<div class="cmp-pane">
    <div class="cmp-label">
      <button class="version-btn" onClick=${(e) => pick(e, side)}><${Icon} name="layers" size=${14} />V${v.number}<${Icon} name="chevDown" size=${13} /></button>
      <span class="muted-text small" title=${v.fileName}>${v.fileName}</span>
      ${isVideo && html`<button class=${cls('ctl', audio === side && 'on')} title="Listen to this side" onClick=${() => setAudio(side)}><${Icon} name=${audio === side ? 'volume' : 'mute'} size=${16} /></button>`}
    </div>
    <div class="cmp-media">
      ${v.kind === 'video' ? html`<video ref=${ref} src=${v.src} preload="auto" playsinline poster=${v.thumb || undefined}></video>` : html`<img src=${v.src} alt="" />`}
    </div>
  </div>`;

  return html`<div class="player-page compare">
    <header class="player-top">
      <div class="pt-left">
        <a class="icon-btn" href=${adapter.assetHref(data.asset.id, right.id)} title="Back to player"><${Icon} name="chevLeft" size=${20} /></a>
        <div class="pt-title"><div class="crumbs small">Compare versions</div><div class="pt-name-row"><h1>${data.asset.name}</h1></div></div>
      </div>
    </header>
    <div class="cmp-panes">${pane(left, L, 'left')}${pane(right, R, 'right')}</div>
    ${isVideo &&
    html`<div class="cmp-controls">
      <button class="ctl" onClick=${() => step(-1)}><${Icon} name="stepBack" size=${17} /></button>
      <button class="ctl ctl-play" onClick=${toggle}><${Icon} name=${playing ? 'pause' : 'play'} size=${20} /></button>
      <button class="ctl" onClick=${() => step(1)}><${Icon} name="stepFwd" size=${17} /></button>
      <span class="tc-readout static">${fmtTC(t, fps)}</span>
      <input class="cmp-scrub" type="range" min="0" max=${dur || 0} step="0.001" value=${t} onInput=${(e) => (L.current.pause(), seek(Number(e.target.value)))} />
      <span class="tc-readout static muted-text">${fmtTC(dur, fps)}</span>
    </div>`}
  </div>`;
}
