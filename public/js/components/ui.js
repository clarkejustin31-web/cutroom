import { useEffect, useRef, useState, useLayoutEffect } from 'preact/hooks';
import { html, createStore, useStore, toasts, cls, initials, colorFor, statusOf } from '../lib.js';
import { Icon } from '../icons.js';

// ---------------- dialogs ----------------
const dialogStore = createStore([]);
let dialogSeq = 0;

export function openDialog(render, { wide = false, className = '' } = {}) {
  return new Promise((resolve) => {
    const id = ++dialogSeq;
    const close = (value) => {
      dialogStore.set((d) => d.filter((x) => x.id !== id));
      resolve(value);
    };
    dialogStore.set((d) => [...d, { id, render, close, wide, className }]);
  });
}

function DialogHost() {
  const list = useStore(dialogStore);
  useEffect(() => {
    if (!list.length) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        list[list.length - 1].close(undefined);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [list]);
  return list.map(
    (d) => html`<div class="modal-backdrop" key=${d.id} onMouseDown=${(e) => e.target === e.currentTarget && d.close(undefined)}>
      <div class=${cls('modal', d.wide && 'modal-wide', d.className)} role="dialog" aria-modal="true">${d.render(d.close)}</div>
    </div>`
  );
}

export function ModalHeader({ title, close, children }) {
  return html`<div class="modal-head"><h2>${title}</h2>${children}<button class="icon-btn" onClick=${() => close(undefined)} aria-label="Close"><${Icon} name="x" /></button></div>`;
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return openDialog((close) => html`
    <${ModalHeader} title=${title} close=${close} />
    <div class="modal-body"><p class="muted-text">${message}</p></div>
    <div class="modal-foot">
      <button class="btn" onClick=${() => close(false)}>${cancelLabel}</button>
      <button class=${cls('btn', danger ? 'btn-danger' : 'btn-primary')} autofocus onClick=${() => close(true)}>${confirmLabel}</button>
    </div>`);
}

function PromptBody({ close, label, value, placeholder, confirmLabel, type = 'text' }) {
  const [v, setV] = useState(value || '');
  const ref = useRef();
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const submit = (e) => {
    e.preventDefault();
    if (v.trim()) close(v.trim());
  };
  return html`<form onSubmit=${submit}>
    <div class="modal-body">
      <label class="field"><span>${label}</span><input ref=${ref} type=${type} value=${v} placeholder=${placeholder} onInput=${(e) => setV(e.target.value)} maxlength="200" /></label>
    </div>
    <div class="modal-foot">
      <button type="button" class="btn" onClick=${() => close(undefined)}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled=${!v.trim()}>${confirmLabel}</button>
    </div>
  </form>`;
}
export function promptDialog({ title, label = 'Name', value = '', placeholder = '', confirmLabel = 'Save', type }) {
  return openDialog((close) => html`<${ModalHeader} title=${title} close=${close} /><${PromptBody} ...${{ close, label, value, placeholder, confirmLabel, type }} />`);
}

// ---------------- menus ----------------
const menuStore = createStore(null);

// items: [{ label, icon, onClick, danger, disabled, checked, divider, header, color }]
let lastClosed = { anchor: null, at: 0 };
export function openMenu(anchor, items, { align = 'left', x, y } = {}) {
  // Clicking the button of an open menu closes it instead of reopening it.
  if (anchor && lastClosed.anchor === anchor && Date.now() - lastClosed.at < 400) return;
  let rect;
  if (x !== undefined) rect = { left: x, right: x, top: y, bottom: y };
  else rect = anchor.getBoundingClientRect();
  menuStore.set({ rect, items: items.filter(Boolean), align, anchor });
}
export const closeMenu = () => menuStore.set(null);

function MenuHost() {
  const m = useStore(menuStore);
  const ref = useRef();
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!m || !ref.current) return setPos(null);
    const el = ref.current.getBoundingClientRect();
    let left = m.align === 'right' ? m.rect.right - el.width : m.rect.left;
    let top = m.rect.bottom + 6;
    if (top + el.height > innerHeight - 8) top = Math.max(8, m.rect.top - el.height - 6);
    left = Math.max(8, Math.min(left, innerWidth - el.width - 8));
    setPos({ left, top });
  }, [m]);
  useEffect(() => {
    if (!m) return;
    const down = (e) => {
      if (ref.current?.contains(e.target)) return;
      if (m.anchor && m.anchor.contains?.(e.target)) lastClosed = { anchor: m.anchor, at: Date.now() };
      closeMenu();
    };
    const key = (e) => e.key === 'Escape' && closeMenu();
    const t = setTimeout(() => {
      window.addEventListener('mousedown', down, true);
      window.addEventListener('keydown', key);
      window.addEventListener('resize', closeMenu);
      window.addEventListener('scroll', closeMenu, true);
    });
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [m]);
  if (!m) return null;
  return html`<div class="menu" ref=${ref} role="menu" style=${pos ? `left:${pos.left}px;top:${pos.top}px` : 'visibility:hidden;left:0;top:0'}>
    ${m.items.map((it, i) =>
      it.divider
        ? html`<div class="menu-divider" key=${i}></div>`
        : it.header
        ? html`<div class="menu-header" key=${i}>${it.header}</div>`
        : html`<button key=${i} role="menuitem" class=${cls('menu-item', it.danger && 'danger', it.checked && 'checked')} disabled=${it.disabled}
            onClick=${() => {
              closeMenu();
              it.onClick?.();
            }}>
            ${it.color ? html`<span class="dot" style=${`background:${it.color}`}></span>` : it.icon ? html`<${Icon} name=${it.icon} size=${16} />` : html`<span class="menu-pad"></span>`}
            <span class="menu-label">${it.label}</span>
            ${it.checked && html`<${Icon} name="check" size=${15} class="menu-check" />`}
            ${it.hint && html`<span class="menu-hint">${it.hint}</span>`}
          </button>`
    )}
  </div>`;
}

// ---------------- toasts ----------------
function ToastHost() {
  const list = useStore(toasts);
  return html`<div class="toasts" aria-live="polite">
    ${list.map((t) => html`<div key=${t.id} class=${'toast toast-' + t.type}>${t.type === 'success' && html`<${Icon} name="checkCircle" size=${17} />`}${t.type === 'error' && html`<${Icon} name="alert" size=${17} />`}<span>${t.message}</span></div>`)}
  </div>`;
}

export function Overlays() {
  return html`<${DialogHost} /><${MenuHost} /><${ToastHost} />`;
}

// ---------------- small pieces ----------------
export function Avatar({ name, size = 26, owner, src }) {
  const box = `width:${size}px;height:${size}px`;
  if (src) return html`<img class=${cls('avatar avatar-img', owner && 'avatar-owner')} src=${src} alt="" style=${box} title=${name} loading="lazy" />`;
  return html`<span class=${cls('avatar', owner && 'avatar-owner')} style=${`${box};font-size:${Math.round(size * 0.4)}px;background:${colorFor(name)}`} title=${name}>${initials(name)}</span>`;
}

export function StatusPill({ status, onClick, small }) {
  const s = statusOf(status);
  const Tag = onClick ? 'button' : 'span';
  return html`<${Tag} class=${cls('status-pill', small && 'small', onClick && 'clickable')} onClick=${onClick} style=${`--c:${s.color}`}>
    <span class="dot"></span>${s.label}${onClick && html`<${Icon} name="chevDown" size=${13} />`}
  </${Tag}>`;
}

export const Spinner = ({ size = 22 }) => html`<span class="spinner" style=${`width:${size}px;height:${size}px`}></span>`;

export function Toggle({ checked, onChange, label, hint }) {
  return html`<label class="toggle-row">
    <span><span class="toggle-label">${label}</span>${hint && html`<span class="toggle-hint">${hint}</span>`}</span>
    <input type="checkbox" class="switch" checked=${checked} onChange=${(e) => onChange(e.target.checked)} />
  </label>`;
}

export function EmptyState({ icon, title, children }) {
  return html`<div class="empty"><div class="empty-icon"><${Icon} name=${icon} size=${30} /></div><h3>${title}</h3>${children}</div>`;
}

export function kindIcon(kind) {
  return { video: 'film', image: 'image', audio: 'music' }[kind] || 'file';
}
