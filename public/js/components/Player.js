import { useEffect, useMemo, useRef, useState, useCallback } from 'preact/hooks';
import { html, createStore, useStore, fmtTC, fmtFps, fmtBytes, fmtDuration, timeAgo, isTyping, clamp, cls, toastError, toast, navigate, FPS_OPTIONS, frameOf, portraitOf } from '../lib.js';
import { Icon } from '../icons.js';
import { openMenu, Spinner, StatusPill, kindIcon, EmptyState } from './ui.js';
import { AnnotationLayer } from './Annotation.js';
import { AreaPicker, AreaMarkers, AreaComposer, areaNumbers } from './AreaComments.js';
import { CommentsPanel } from './Comments.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const prefs = {
  get tc() {
    return localStorage.getItem('cutroom_tc') || 'smpte';
  },
  set tc(v) {
    localStorage.setItem('cutroom_tc', v);
  },
};

/**
 * The review workspace used by both the owner app and client review links.
 * adapter: see OwnerApp / ReviewApp for the shape.
 */
export function ReviewPlayer({ adapter, assetId, versionId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    adapter
      .getAsset(assetId)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e));
    return () => (alive = false);
  }, [assetId, reloadKey]);

  if (error) return html`<div class="page-center"><${EmptyState} icon="alert" title=${error.status === 404 ? 'Not found' : "Couldn't load this file"}><p>${error.message}</p>${adapter.backHref(null) && html`<a class="btn" href=${adapter.backHref(null)}>Go back</a>`}</${EmptyState}></div>`;
  if (!data || data.asset.id !== assetId) return html`<div class="page-center"><${Spinner} size=${32} /></div>`;

  const versions = data.versions;
  const version = versions.find((v) => v.id === versionId) || versions[versions.length - 1];
  return html`<${Workspace} key=${version.id} adapter=${adapter} data=${data} version=${version} reload=${() => setReloadKey((k) => k + 1)} setData=${setData} />`;
}

function Workspace({ adapter, data, version, reload, setData }) {
  const { asset, versions } = data;
  const mediaRef = useRef();
  const stageRef = useRef();
  const clock = useMemo(() => createStore(0), []);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(version.duration || 0);
  const [fps, setFps] = useState(version.fps || 24);
  const [tcMode, setTcMode] = useState(prefs.tc);
  const [comments, setComments] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [showAnno, setShowAnno] = useState(false);
  const [draw, setDraw] = useState({ on: false, tool: 'arrow', color: '#ff3b30', shapes: [] });
  const [rangeIn, setRangeIn] = useState(null);
  const [area, setArea] = useState({ on: false, draft: null });
  const [hoverId, setHoverId] = useState(null);
  const [rect, setRect] = useState(null);
  const [buffering, setBuffering] = useState(false);
  const [started, setStarted] = useState(false);
  const [mediaError, setMediaError] = useState(null);
  const timed = version.kind === 'video' || version.kind === 'audio';
  const visual = version.playable && (version.kind === 'video' || version.kind === 'image');
  const canMark = visual && adapter.canComment;
  const areaNums = useMemo(() => areaNumbers(comments), [comments]);

  // ----- comments -----
  const loadComments = useCallback(async () => {
    try {
      const { comments } = await adapter.listComments(version.id);
      setComments(comments);
      if (adapter.role === 'owner' && comments.some((c) => !c.seen)) adapter.markSeen(version.id).catch(() => {});
    } catch (e) {
      if (e.status !== 401) toastError(e);
    }
  }, [version.id]);
  useEffect(() => {
    loadComments();
    const t = setInterval(() => document.visibilityState === 'visible' && loadComments(), 15000);
    return () => clearInterval(t);
  }, [loadComments]);

  // ----- media element wiring -----
  useEffect(() => {
    const m = mediaRef.current;
    if (!m || !timed) return;
    let raf = 0;
    const tick = () => {
      clock.set(m.currentTime);
      if (!m.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      setStarted(true);
      setShowAnno(false);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      clock.set(m.currentTime);
    };
    const onTime = () => clock.set(m.currentTime);
    const onMeta = () => isFinite(m.duration) && setDuration(m.duration);
    const onWait = () => setBuffering(true);
    const onReady = () => setBuffering(false);
    const onErr = () => setMediaError(m.error?.code === 4 ? "This browser can't play this file's format." : 'The file could not be loaded.');
    const evs = { play: onPlay, pause: onPause, ended: onPause, timeupdate: onTime, seeked: onTime, loadedmetadata: onMeta, durationchange: onMeta, waiting: onWait, playing: onReady, canplay: onReady, seeking: onTime, error: onErr };
    Object.entries(evs).forEach(([k, f]) => m.addEventListener(k, f));
    return () => {
      cancelAnimationFrame(raf);
      Object.entries(evs).forEach(([k, f]) => m.removeEventListener(k, f));
    };
  }, [version.id]);

  // Fit the drawing layer to the visible picture (letterboxing aware).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const m = mediaRef.current;
      const box = el.querySelector('.media-box');
      if (!m || !box) return;
      // The picture's box inside the media element (which may be inset from the stage for vertical frames).
      const own = m.clientWidth > 0 && m.clientHeight > 0;
      const W = own ? m.clientWidth : box.clientWidth;
      const H = own ? m.clientHeight : box.clientHeight;
      const ox = own ? m.offsetLeft : 0;
      const oy = own ? m.offsetTop : 0;
      const iw = m.videoWidth || m.naturalWidth || version.width;
      const ih = m.videoHeight || m.naturalHeight || version.height;
      if (!iw || !ih || !W || !H) return setRect(null);
      const s = Math.min(W / iw, H / ih);
      const w = iw * s;
      const h = ih * s;
      const left = (W - w) / 2;
      const top = (H - h) / 2;
      setRect({ left: ox + left, top: oy + top, width: w, height: h });
      // Vertical frames: round the picture's own corners (the element itself spans the letterbox).
      m.style.clipPath = portraitOf(iw, ih) ? `inset(${top}px ${W - w - left}px ${H - h - top}px ${left}px round 14px)` : '';
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const m = mediaRef.current;
    m?.addEventListener?.('loadedmetadata', measure);
    m?.addEventListener?.('load', measure);
    measure();
    return () => {
      ro.disconnect();
      m?.removeEventListener?.('loadedmetadata', measure);
      m?.removeEventListener?.('load', measure);
    };
  }, [version.id]);

  // ----- transport -----
  const m = () => mediaRef.current;
  const seek = (t) => {
    const el = m();
    if (!el || !timed) return;
    const d = isFinite(el.duration) ? el.duration : duration;
    el.currentTime = clamp(t, 0, d || 0);
    clock.set(el.currentTime);
    if (el.currentTime > 0) setStarted(true);
  };
  const togglePlay = () => {
    const el = m();
    if (!el || !timed) return;
    if (draw.on) setDraw((d) => ({ ...d, on: false }));
    if (area.on) stopArea();
    el.paused ? el.play().catch(() => {}) : el.pause();
  };
  const pause = () => m()?.pause?.();
  const step = (frames) => {
    const el = m();
    if (!el || !timed) return;
    el.pause();
    const f = frameOf(el.currentTime, fps) + frames;
    seek((f + 0.5) / fps);
  };

  const selectComment = (c, { scroll = false } = {}) => {
    setSelectedId(c.id);
    if (draw.on) setDraw((d) => ({ ...d, on: false, shapes: [] }));
    if (area.on) stopArea();
    if (c.timeIn !== null && c.timeIn !== undefined && timed) {
      pause();
      seek(c.timeIn);
    }
    setShowAnno(true);
    if (scroll) requestAnimationFrame(() => document.getElementById('c-' + c.id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const selected = comments.find((c) => c.id === selectedId);

  const startDrawing = () => {
    pause();
    setSelectedId(null);
    setShowAnno(false);
    stopArea();
    setDraw((d) => ({ ...d, on: true }));
  };

  // ----- area comments -----
  const startArea = () => {
    if (!canMark) return;
    pause();
    setStarted(true);
    setSelectedId(null);
    setShowAnno(false);
    setDraw((d) => ({ ...d, on: false, shapes: [] }));
    setArea({ on: true, draft: null });
    // On phones the comment list sits under the video: bring the frame back into view.
    requestAnimationFrame(() => stageRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const stopArea = () => setArea({ on: false, draft: null });
  // Read through a ref: a key press can reach the previous render's handler.
  const areaOn = useRef(false);
  areaOn.current = area.on;
  const toggleArea = () => (areaOn.current ? stopArea() : startArea());
  const areaPosted = async (id) => {
    stopArea();
    setRangeIn(null);
    await loadComments();
    if (id) {
      setSelectedId(id);
      setShowAnno(true);
      requestAnimationFrame(() => document.getElementById('c-' + id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  };

  // ----- keyboard -----
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e)) {
        if (e.key === 'Escape') e.target.blur();
        return;
      }
      const k = e.key;
      if (k === ' ' || k === 'k' || k === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (k === 'ArrowLeft') {
        e.preventDefault();
        e.shiftKey ? (pause(), seek(m().currentTime - 1)) : step(-1);
      } else if (k === 'ArrowRight') {
        e.preventDefault();
        e.shiftKey ? (pause(), seek(m().currentTime + 1)) : step(1);
      } else if (k === 'j' || k === 'J') seek((m()?.currentTime || 0) - 5);
      else if (k === 'l' || k === 'L') {
        const el = m();
        if (!el) return;
        if (el.paused) el.play().catch(() => {});
        else el.playbackRate = Math.min(2, el.playbackRate >= 1 ? el.playbackRate * 2 : 1);
      } else if (k === 'f' || k === 'F') fullscreen();
      else if (k === 'm' || k === 'M') m() && (m().muted = !m().muted);
      else if ((k === 'a' || k === 'A') && canMark) toggleArea();
      else if (k === 'c' || k === 'C' || k === 'Enter') {
        e.preventDefault();
        document.querySelector('.composer textarea')?.focus();
      } else if (k === 'Escape') {
        stopArea();
        setDraw((d) => ({ ...d, on: false, shapes: [] }));
        setSelectedId(null);
        setRangeIn(null);
      } else if (k === 'Home') seek(0);
      else if (k === 'End') seek(duration);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const fullscreen = () => {
    const el = stageRef.current;
    if (document.fullscreenElement) document.exitFullscreen();
    else el?.requestFullscreen?.().catch(() => {});
  };

  // ----- header actions -----
  const versionMenu = (e) => {
    const items = [...versions].reverse().map((v) => ({
      label: `V${v.number}  ·  ${v.fileName}`,
      hint: timeAgo(v.createdAt),
      checked: v.id === version.id,
      onClick: () => navigate(adapter.assetHref(asset.id, v.id)),
    }));
    const extra = [];
    if (versions.length > 1 && versions.every((v) => v.kind === 'video' || v.kind === 'image')) {
      const prev = versions[versions.length - 2]?.id;
      extra.push({ label: 'Compare versions', icon: 'compare', onClick: () => navigate(adapter.compareHref(asset.id, version.id === prev ? versions[versions.length - 1].id : prev, version.id)) });
    }
    if (adapter.role === 'owner') {
      extra.push({ label: 'Upload new version', icon: 'upload', onClick: () => adapter.uploadVersion(asset) });
      extra.push({ label: 'Manage versions', icon: 'layers', onClick: () => adapter.manageVersions(asset, versions, reload) });
    }
    openMenu(e.currentTarget, [{ header: 'Versions' }, ...items, ...(extra.length ? [{ divider: true }, ...extra] : [])]);
  };

  const setStatus = async (status) => {
    try {
      await adapter.setStatus(asset.id, status);
      setData((d) => ({ ...d, asset: { ...d.asset, status } }));
      loadComments();
      if (adapter.role !== 'owner') toast(status === 'approved' ? 'Approved. Thanks!' : 'Marked as needing changes', 'success');
    } catch (e) {
      if (e.message !== 'cancelled') toastError(e);
    }
  };

  const onFps = async (f) => {
    setFps(f);
    if (adapter.role === 'owner') adapter.setFps(version.id, f).catch(toastError);
  };

  const settingsMenu = (e) =>
    openMenu(
      e.currentTarget,
      [
        { header: 'Timecode' },
        ...[['smpte', 'Timecode (HH:MM:SS:FF)'], ['standard', 'Standard (MM:SS)'], ['frames', 'Frames']].map(([id, label]) => ({
          label,
          checked: tcMode === id,
          onClick: () => ((prefs.tc = id), setTcMode(id)),
        })),
        { divider: true },
        { header: adapter.role === 'owner' ? 'Frame rate' : 'Frame rate (display only)' },
        ...FPS_OPTIONS.map((f) => ({ label: `${fmtFps(f)} fps`, checked: Math.abs(f - fps) < 0.001, onClick: () => onFps(f) })),
      ],
      { align: 'right' }
    );

  const media = renderMedia(version, mediaRef, mediaError);
  // Vertical video and photos play in a portrait window over a soft, blurred copy of the frame.
  const tall = visual && !mediaError ? portraitOf(version.width, version.height) : null;
  const wm = visual && !mediaError ? adapter.watermark?.() : null;
  const annoShapes = draw.on ? draw.shapes : showAnno && selected?.annotation ? selected.annotation.shapes : null;
  const statusEditable = adapter.role === 'owner';

  return html`<div class="player-page">
    <header class="player-top">
      <div class="pt-left">
        ${adapter.backHref(asset) && html`<a class="icon-btn" href=${adapter.backHref(asset)} title="Back"><${Icon} name="chevLeft" size=${20} /></a>`}
        <div class="pt-title">
          <div class="crumbs small">${adapter.crumbs(data)}</div>
          <div class="pt-name-row">
            <h1 title=${asset.name}>${asset.name}</h1>
            ${versions.length > 1 || adapter.role === 'owner'
              ? html`<button class="version-btn" onClick=${versionMenu} title="Versions"><${Icon} name="layers" size=${14} />V${version.number}${versions.length > 1 ? html`<span class="muted-text">/${versions.length}</span>` : ''}<${Icon} name="chevDown" size=${13} /></button>`
              : null}
          </div>
        </div>
      </div>
      <div class="pt-right">
        ${statusEditable
          ? html`<${StatusPill} status=${asset.status} onClick=${(e) => adapter.statusMenu(e.currentTarget, asset.status, setStatus)} />`
          : html`<${StatusPill} status=${asset.status} />`}
        ${adapter.canApprove &&
        html`<button class="btn btn-sm btn-ghost-danger" onClick=${() => setStatus('changes')}>Request changes</button>
          <button class="btn btn-sm btn-success" onClick=${() => setStatus('approved')}><${Icon} name="check" size=${15} />Approve</button>`}
        ${version.download && html`<a class="btn btn-sm" href=${version.download} download data-native title="Download original"><${Icon} name="download" size=${16} />Download</a>`}
        ${adapter.role === 'owner' && html`<button class="btn btn-sm btn-primary" onClick=${() => adapter.share(asset)}><${Icon} name="link" size=${15} />Share</button>`}
      </div>
    </header>

    <div class="player-body">
      <div class="stage-col">
        <div class=${cls('stage', draw.on && 'drawing', area.on && 'marking')} ref=${stageRef}>
          <div class=${cls('media-box', tall && 'tall')} onClick=${(e) => !draw.on && !area.on && e.target.closest('.media-box') && timed && togglePlay()}>
            ${tall && version.thumb && html`<div class="stage-ambient" style=${`background-image:url(${version.thumb})`} aria-hidden="true"></div>`}
            ${media}
            ${tall && rect && html`<div class="v-frame" style=${`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`} aria-hidden="true">
              <span class="v-frame-tag">${tall.label}</span>
            </div>`}
            ${version.playable && html`<${AnnotationLayer} rect=${rect} shapes=${annoShapes} editable=${draw.on} tool=${draw.tool} color=${draw.color}
              onChange=${(shapes) => setDraw((d) => ({ ...d, shapes }))} />`}
            ${visual && html`<${AreaMarkers} rect=${rect} comments=${comments} nums=${areaNums} clock=${clock} fps=${fps} timed=${timed}
              playing=${playing} selectedId=${showAnno ? selectedId : null} hoverId=${hoverId} setHoverId=${setHoverId}
              onSelect=${(c) => selectComment(c, { scroll: true })} dim=${draw.on || area.on} />`}
            ${area.on && html`<${AreaPicker} rect=${rect} draft=${area.draft} onDraft=${(draft) => setArea({ on: true, draft })} />`}
            ${area.on && !area.draft && html`<div class="area-hint"><${Icon} name="select" size=${15} />Drag to mark an area, or click to drop a pin<span class="area-hint-esc">Esc to cancel</span></div>`}
            ${area.on && html`<${AreaComposer} adapter=${adapter} version=${version} rect=${rect} draft=${area.draft} timed=${timed}
              clock=${clock} fps=${fps} tcMode=${tcMode} rangeIn=${rangeIn} onCancel=${stopArea} onPosted=${areaPosted} />`}
            ${wm && html`<${Watermark} wm=${wm} rect=${rect} />`}
            ${buffering && playing && html`<div class="stage-spinner"><${Spinner} size=${36} /></div>`}
            ${!playing && !started && timed && version.playable && !draw.on && !area.on && !mediaError && html`<button class="big-play" onClick=${(e) => (e.stopPropagation(), togglePlay())} aria-label="Play"><${Icon} name="play" size=${30} /></button>`}
          </div>
          ${timed && version.playable && !mediaError
            ? html`<${Controls} mediaRef=${mediaRef} clock=${clock} playing=${playing} duration=${duration} fps=${fps} tcMode=${tcMode}
                setTcMode=${(v) => ((prefs.tc = v), setTcMode(v))} togglePlay=${togglePlay} step=${step} seek=${seek} pause=${pause}
                comments=${comments} selectedId=${selectedId} onSelect=${(c) => selectComment(c, { scroll: true })}
                rangeIn=${rangeIn} version=${version} fullscreen=${fullscreen} settingsMenu=${settingsMenu} />`
            : html`<div class="controls-static">${version.kind === 'image' ? `${version.width || '?'} × ${version.height || '?'}` : ''} · ${fmtBytes(version.size)}</div>`}
        </div>
      </div>
      <${CommentsPanel} adapter=${adapter} version=${version} comments=${comments} reload=${loadComments} timed=${timed && version.playable}
        clock=${clock} fps=${fps} tcMode=${tcMode} selectedId=${selectedId} onSelect=${selectComment} pause=${pause}
        draw=${draw} setDraw=${setDraw} startDrawing=${startDrawing} rangeIn=${rangeIn} setRangeIn=${setRangeIn}
        canDraw=${visual} areaOn=${area.on} toggleArea=${toggleArea} areaNums=${areaNums} hoverId=${hoverId} setHoverId=${setHoverId}
        versionCount=${versions.length} reloadAsset=${reload} />
    </div>
  </div>`;
}

// Drawn over the picture for reviewers when the link asks for it, so a screen recording shows
// who watched, when and from where. It sits inside the picture area and goes fullscreen with it.
function Watermark({ wm, rect }) {
  const style = rect ? `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px` : 'inset:0';
  return html`<div class="watermark" style=${style} aria-hidden="true">
    <div class="wm-id"><div>${wm.name}</div><div>${wm.date}</div>${wm.ip && html`<div>${wm.ip}</div>`}</div>
    <div class="wm-text">${wm.text}</div>
  </div>`;
}

function renderMedia(version, ref, mediaError) {
  if (mediaError || !version.playable) {
    return html`<div class="no-preview">
      <${Icon} name=${kindIcon(version.kind)} size=${44} />
      <p>${mediaError || "Preview isn't available for this file in the browser."}</p>
      <p class="muted-text small">${version.fileName} · ${fmtBytes(version.size)}</p>
      ${version.download && html`<a class="btn" href=${version.download} download data-native><${Icon} name="download" size=${16} />Download</a>`}
    </div>`;
  }
  if (version.kind === 'video') return html`<video ref=${ref} src=${version.src} preload="auto" playsinline poster=${version.thumb || undefined}></video>`;
  if (version.kind === 'image') return html`<img ref=${ref} src=${version.src} alt=${version.fileName} draggable="false" />`;
  if (version.kind === 'audio')
    return html`<div class="audio-art"><${Icon} name="music" size=${64} /><div>${version.fileName}</div><audio ref=${ref} src=${version.src} preload="auto"></audio></div>`;
  return html`<div class="no-preview"><${Icon} name="file" size=${44} /><p>${version.fileName}</p></div>`;
}

// ---------------- transport bar ----------------
function TimecodeReadout({ clock, fps, mode, onClick, duration }) {
  const t = useStore(clock);
  return html`<button class="tc-readout" onClick=${onClick} title="Change timecode format">
    <span>${fmtTC(t, fps, mode)}</span><span class="tc-total">${fmtTC(duration, fps, mode)}</span>
  </button>`;
}

function Controls({ mediaRef, clock, playing, duration, fps, tcMode, setTcMode, togglePlay, step, seek, pause, comments, selectedId, onSelect, rangeIn, version, fullscreen, settingsMenu }) {
  const [vol, setVol] = useState(() => Number(localStorage.getItem('cutroom_vol') ?? 1));
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.volume = vol;
    el.muted = muted;
    el.loop = loop;
    const sync = () => {
      setMuted(el.muted);
      setRate(el.playbackRate);
    };
    el.addEventListener('volumechange', sync);
    el.addEventListener('ratechange', sync);
    return () => {
      el.removeEventListener('volumechange', sync);
      el.removeEventListener('ratechange', sync);
    };
  }, [mediaRef.current]);
  const cycleTc = () => setTcMode({ smpte: 'standard', standard: 'frames', frames: 'smpte' }[tcMode] || 'smpte');
  const speedMenu = (e) =>
    openMenu(e.currentTarget, SPEEDS.map((s) => ({ label: `${s}×`, checked: s === rate, onClick: () => (mediaRef.current.playbackRate = s) })), { align: 'right' });

  return html`<div class="controls">
    <${Timeline} clock=${clock} duration=${duration} fps=${fps} tcMode=${tcMode} seek=${seek} pause=${pause} comments=${comments}
      selectedId=${selectedId} onSelect=${onSelect} rangeIn=${rangeIn} filmstrip=${version.filmstrip} frames=${version.filmstripFrames} />
    <div class="controls-row">
      <div class="cr-left">
        <button class="ctl" onClick=${() => step(-1)} title="Previous frame (←)"><${Icon} name="stepBack" size=${17} /></button>
        <button class="ctl ctl-play" onClick=${togglePlay} title="Play/Pause (Space)"><${Icon} name=${playing ? 'pause' : 'play'} size=${20} /></button>
        <button class="ctl" onClick=${() => step(1)} title="Next frame (→)"><${Icon} name="stepFwd" size=${17} /></button>
        <${TimecodeReadout} clock=${clock} fps=${fps} mode=${tcMode} onClick=${cycleTc} duration=${duration} />
      </div>
      <div class="cr-right">
        <div class="volume">
          <button class="ctl" onClick=${() => (mediaRef.current.muted = !muted)} title="Mute (M)"><${Icon} name=${muted || vol === 0 ? 'mute' : 'volume'} size=${18} /></button>
          <input type="range" min="0" max="1" step="0.05" value=${muted ? 0 : vol} aria-label="Volume"
            onInput=${(e) => {
              const v = Number(e.target.value);
              setVol(v);
              localStorage.setItem('cutroom_vol', v);
              mediaRef.current.volume = v;
              mediaRef.current.muted = v === 0;
            }} />
        </div>
        <button class="ctl ctl-text" onClick=${speedMenu} title="Playback speed">${rate}×</button>
        <button class=${cls('ctl', loop && 'on')} onClick=${() => {
          setLoop(!loop);
          mediaRef.current.loop = !loop;
        }} title="Loop"><${Icon} name="loop" size=${17} /></button>
        <button class="ctl ctl-text" onClick=${settingsMenu} title="Timecode and frame rate">${fmtFps(fps)} fps</button>
        <button class="ctl" onClick=${fullscreen} title="Fullscreen (F)"><${Icon} name="expand" size=${17} /></button>
      </div>
    </div>
  </div>`;
}

function Timeline({ clock, duration, fps, tcMode, seek, pause, comments, selectedId, onSelect, rangeIn, filmstrip, frames }) {
  const t = useStore(clock);
  const track = useRef();
  const [hover, setHover] = useState(null);
  const dragging = useRef(false);
  const pct = (x) => (duration ? clamp((x / duration) * 100, 0, 100) : 0);
  const timeAt = (e) => {
    const r = track.current.getBoundingClientRect();
    return { time: clamp((e.clientX - r.left) / r.width, 0, 1) * duration, x: clamp(e.clientX - r.left, 0, r.width), w: r.width };
  };
  const down = (e) => {
    if (e.button !== 0 || !duration) return;
    dragging.current = true;
    track.current.setPointerCapture(e.pointerId);
    pause();
    seek(timeAt(e).time);
  };
  const move = (e) => {
    if (!duration) return;
    const h = timeAt(e);
    setHover(h);
    if (dragging.current) seek(h.time);
  };
  const up = () => (dragging.current = false);

  const top = comments.filter((c) => !c.parentId && c.kind === 'comment' && c.timeIn !== null);
  const frameIdx = hover && frames ? Math.min(frames - 1, Math.floor((hover.time / duration) * frames)) : 0;

  return html`<div class="timeline">
    <div class="markers">
      ${top.map((c) => {
        const left = pct(c.timeIn);
        const width = c.timeOut ? Math.max(0.4, pct(c.timeOut) - left) : 0;
        return html`<button key=${c.id} class=${cls('marker', c.id === selectedId && 'active', c.completed && 'done', c.isOwner && 'owner')}
          style=${`left:${left}%;${width ? `width:${width}%` : ''}`} data-range=${width ? '1' : undefined}
          onClick=${() => onSelect(c)} title=${`${c.authorName}: ${c.body}`}>
          <span class=${cls('marker-dot', c.authorAvatar && 'has-photo')} style=${`background:${markerColor(c)}`}>${c.authorAvatar
            ? html`<img src=${c.authorAvatar} alt="" draggable="false" />`
            : (c.authorName || '?')[0].toUpperCase()}</span>
        </button>`;
      })}
    </div>
    <div class="track" ref=${track} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerLeave=${() => !dragging.current && setHover(null)}>
      <div class="track-bg"></div>
      ${rangeIn !== null && html`<div class="track-range" style=${`left:${pct(Math.min(rangeIn, t))}%;width:${Math.abs(pct(t) - pct(rangeIn))}%`}></div>`}
      <div class="track-fill" style=${`width:${pct(t)}%`}></div>
      <div class="playhead" style=${`left:${pct(t)}%`}></div>
      ${hover && html`<div class="scrub-tip" style=${`left:${clamp(hover.x, 70, hover.w - 70)}px`}>
        ${filmstrip && frames ? html`<div class="scrub-frame" style=${`background-image:url(${filmstrip});background-size:${frames * 100}% 100%;background-position:${frames > 1 ? (frameIdx / (frames - 1)) * 100 : 0}% 0`}></div>` : null}
        <span>${fmtTC(hover.time, fps, tcMode)}</span>
      </div>`}
    </div>
  </div>`;
}

const markerColor = (c) => (c.completed ? '#3a3a46' : c.isOwner ? '#3a86ff' : '#ff8a3d');
