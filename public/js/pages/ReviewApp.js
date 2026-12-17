import { useEffect, useMemo, useState } from 'preact/hooks';
import { html, api, useStore, route, navigate, toast, toastError, prefs, setPrefs, squareImage, pickImage } from '../lib.js';
import { Icon } from '../icons.js';
import { Spinner, EmptyState, openDialog, ModalHeader, Avatar } from '../components/ui.js';
import { AssetGrid, sortItems } from '../components/Browser.js';
import { ReviewPlayer } from '../components/Player.js';
import { ComparePage } from '../components/Compare.js';

// ---------- reviewer identity (kept in this browser only) ----------
function reviewerKey() {
  let k = localStorage.getItem('cutroom_rkey');
  if (!k) {
    k = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('cutroom_rkey', k);
  }
  return k;
}
const getMe = () => {
  try {
    return JSON.parse(localStorage.getItem('cutroom_reviewer')) || null;
  } catch {
    return null;
  }
};

function NameForm({ close, me, photoApi }) {
  const [name, setName] = useState(me?.name || '');
  const [email, setEmail] = useState(me?.email || '');
  const [avatar, setAvatar] = useState(me?.avatar || null);
  const [busy, setBusy] = useState(false);
  const photo = async (remove) => {
    setBusy(true);
    try {
      if (remove) setAvatar((await photoApi('/me/avatar', { method: 'DELETE' })).avatar);
      else {
        const file = await pickImage();
        if (file) setAvatar((await photoApi('/me/avatar', { method: 'PUT', body: { image: await squareImage(file) } })).avatar);
      }
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return html`<form onSubmit=${(e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const v = { name: name.trim().slice(0, 80), email: email.trim().slice(0, 200), avatar };
    localStorage.setItem('cutroom_reviewer', JSON.stringify(v));
    close(v);
  }}>
    <div class="modal-body">
      <p class="muted-text">Your name appears next to your comments so the editor knows who said what.</p>
      ${photoApi &&
      html`<div class="profile-photo small">
        <${Avatar} name=${name || '?'} src=${avatar} size=${56} />
        <div class="profile-photo-actions">
          <button type="button" class="btn btn-sm" disabled=${busy} onClick=${() => photo(false)}><${Icon} name="upload" size=${14} />${avatar ? 'Change photo' : 'Add a photo'}</button>
          ${avatar && html`<button type="button" class="btn btn-sm btn-ghost-danger" disabled=${busy} onClick=${() => photo(true)}>Remove</button>`}
          <p class="muted-text small">Optional. Shown next to your comments.</p>
        </div>
      </div>`}
      <label class="field"><span>Your name</span><input autofocus value=${name} maxlength="80" placeholder="e.g. Priya Shah" onInput=${(e) => setName(e.target.value)} /></label>
      <label class="field"><span>Email <em>(optional)</em></span><input type="email" value=${email} maxlength="200" placeholder="you@example.com" onInput=${(e) => setEmail(e.target.value)} /></label>
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${() => close(null)}>Cancel</button><button class="btn btn-primary" disabled=${!name.trim()}>Continue</button></div>
  </form>`;
}
const askName = (me, photoApi) => openDialog((close) => html`<${ModalHeader} title=${me ? 'Your name and photo' : 'Before you comment'} close=${close} /><${NameForm} close=${close} me=${me} photoApi=${photoApi} />`);

export function ReviewApp({ token }) {
  const r = useStore(route);
  const [share, setShare] = useState(null);
  const [error, setError] = useState(null);
  const [me, setMe] = useState(getMe());

  const loadShare = () =>
    api(`/api/r/${token}`, { headers: { 'x-reviewer-key': reviewerKey(), ...(getMe()?.name ? { 'x-reviewer-name': encodeURIComponent(getMe().name) } : {}) } })
      .then((d) => setShare(d.share))
      .catch(setError);
  // Photo calls go through the link, so only people with the link can add one.
  const photoApi = (path, opts = {}) => api(`/api/r/${token}${path}`, { ...opts, headers: { 'x-reviewer-key': reviewerKey() } });
  useEffect(() => {
    if (!share || share.needPassword) return;
    photoApi('/me')
      .then((r) => {
        const cur = getMe();
        if (cur && cur.avatar !== r.avatar) {
          const v = { ...cur, avatar: r.avatar };
          localStorage.setItem('cutroom_reviewer', JSON.stringify(v));
          setMe(v);
        }
      })
      .catch(() => {});
  }, [share?.needPassword, !!share]);
  useEffect(() => {
    loadShare();
  }, [token]);
  useEffect(() => {
    if (share?.title) document.title = `${share.title} · Review`;
  }, [share]);

  const adapter = useMemo(() => {
    if (!share) return null;
    const key = reviewerKey();
    const rapi = async (path, opts = {}) => {
      try {
        const name = getMe()?.name;
        return await api(`/api/r/${token}${path}`, { ...opts, headers: { 'x-reviewer-key': key, ...(name ? { 'x-reviewer-name': encodeURIComponent(name) } : {}) } });
      } catch (e) {
        if (e.data?.needPassword) loadShare();
        throw e;
      }
    };
    const ensureIdentity = async () => {
      const cur = getMe();
      if (cur?.name) return cur;
      const v = await askName(null, photoApi);
      if (v) setMe(v);
      return v;
    };
    const who = () => getMe() || {};
    const base = `/r/${token}`;
    return {
      role: 'reviewer',
      canComment: share.allowComments,
      canApprove: share.allowApprove,
      getAsset: (id) => rapi(`/assets/${id}`),
      listComments: (vid) => rapi(`/versions/${vid}/comments`),
      addComment: (vid, body) => rapi(`/versions/${vid}/comments`, { method: 'POST', body: { ...body, authorName: who().name, authorEmail: who().email } }),
      editComment: (id, body) => rapi(`/comments/${id}`, { method: 'PATCH', body: { body } }),
      deleteComment: (id) => rapi(`/comments/${id}`, { method: 'DELETE' }),
      likeComment: async (id) => {
        if (!(await ensureIdentity())) throw new Error('cancelled');
        return rapi(`/comments/${id}/like`, { method: 'POST' });
      },
      uploader: () => share.owner || { name: 'Owner', avatar: null },
      watermark: () => share.watermark && { name: getMe()?.name || 'Guest viewer', date: new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), ip: share.watermark.ip, text: share.watermark.text },
      setStatus: async (aid, status) => {
        if (!(await ensureIdentity())) throw new Error('cancelled');
        return rapi(`/assets/${aid}/status`, { method: 'POST', body: { status, authorName: who().name, authorEmail: who().email } });
      },
      identity: () => getMe()?.name,
      ensureIdentity,
      assetHref: (aid, vid) => `${base}/a/${aid}${vid ? `?v=${vid}` : ''}`,
      compareHref: (aid, a, b) => `${base}/compare/${aid}?a=${a}&b=${b}`,
      backHref: (asset) =>
        share.scope === 'asset' ? null : share.scope === 'assets' ? base : `${base}${asset?.folderId && asset.folderId !== share.rootFolderId ? `?f=${asset.folderId}` : ''}`,
      crumbs: (data) => share.scope === 'asset' ? html`<span>${share.projectName}</span>` : html`<span>${share.title}</span>${data.path.slice(share.scope === 'folder' ? 1 : 0).map((f) => html` / <span>${f.name}</span>`)}`,
      rapi,
    };
  }, [share, token]);

  if (error)
    return html`<div class="review-shell"><${ReviewHeader} /><div class="page-center"><${EmptyState} icon="lock" title=${error.status === 410 ? 'Link expired' : 'Link unavailable'}><p>${error.message}</p><p class="muted-text">Ask the person who sent it for a new link.</p></${EmptyState}></div></div>`;
  if (!share) return html`<div class="page-center"><${Spinner} size=${32} /></div>`;
  if (share.needPassword) return html`<div class="review-shell"><${ReviewHeader} /><${PasswordGate} token=${token} share=${share} onUnlocked=${setShare} /></div>`;

  const sub = r.path.slice(`/r/${token}`.length);
  let m;
  let page;
  if ((m = sub.match(/^\/a\/([\w-]+)$/))) page = html`<${ReviewPlayer} key=${m[1]} adapter=${adapter} assetId=${m[1]} versionId=${r.query.get('v')} />`;
  else if ((m = sub.match(/^\/compare\/([\w-]+)$/))) page = html`<${ComparePage} adapter=${adapter} assetId=${m[1]} a=${r.query.get('a')} b=${r.query.get('b')} />`;
  else if (share.scope === 'asset') page = html`<${ReviewPlayer} adapter=${adapter} assetId=${share.assetId} versionId=${r.query.get('v')} />`;
  else page = html`<${ReviewBrowser} adapter=${adapter} share=${share} token=${token} folderId=${r.query.get('f')} />`;

  return html`<div class="review-shell">
    <${ReviewHeader} share=${share} me=${me} onMe=${async () => {
      const v = await askName(getMe(), share && !share.needPassword ? photoApi : null);
      if (v) setMe(v);
    }} />
    <div class="review-main">${page}</div>
  </div>`;
}

function ThemeToggle() {
  const p = useStore(prefs);
  const dark = document.documentElement.dataset.theme !== 'light';
  return html`<button class="icon-btn" onClick=${() => setPrefs({ theme: dark ? 'light' : 'dark' })} title=${dark ? 'Light mode' : 'Dark mode'} aria-label=${dark ? 'Switch to light mode' : 'Switch to dark mode'} data-theme-pref=${p.theme}>
    <${Icon} name=${dark ? 'sun' : 'moon'} size=${17} />
  </button>`;
}

function ReviewHeader({ share, me, onMe }) {
  return html`<header class="review-head">
    <div class="rh-left"><img src="/icon-96.png" alt="" width="22" height="22" /><span class="rh-title">${share ? share.title : 'Cutroom'}</span>${share && share.title !== share.projectName && html`<span class="muted-text small">${share.projectName}</span>`}</div>
    ${share &&
    html`<div class="rh-right">
      <${ThemeToggle} />
      ${me?.name
        ? html`<button class="me-chip" onClick=${onMe} title="Your name and photo"><${Avatar} name=${me.name} src=${me.avatar} size=${22} /><span>${me.name}</span></button>`
        : share.allowComments && html`<button class="btn btn-sm btn-quiet" onClick=${onMe}>Add your name</button>`}
    </div>`}
  </header>`;
}

function PasswordGate({ token, share, onUnlocked }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return html`<div class="page-center"><form class="gate" onSubmit=${async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const d = await api(`/api/r/${token}/unlock`, { method: 'POST', body: { password: pw } });
      onUnlocked(d.share);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }}>
    <div class="gate-icon"><${Icon} name="lock" size=${26} /></div>
    <h2>${share.title}</h2>
    <p class="muted-text">This review link is password protected.</p>
    <input type="password" autofocus placeholder="Password" value=${pw} onInput=${(e) => setPw(e.target.value)} />
    ${err && html`<div class="err">${err}</div>`}
    <button class="btn btn-primary" disabled=${!pw || busy}>View</button>
  </form></div>`;
}

function ReviewBrowser({ adapter, share, token, folderId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setData(null);
    adapter.rapi(`/contents${folderId ? `?folder=${folderId}` : ''}`).then(setData).catch(setError);
  }, [folderId]);
  if (error) return html`<div class="page-center"><${EmptyState} icon="alert" title="Couldn't load"><p>${error.message}</p></${EmptyState}></div>`;
  if (!data) return html`<div class="page-center"><${Spinner} size=${28} /></div>`;
  const base = `/r/${token}`;
  const path = data.path;
  return html`<div class="project review-browser">
    <div class="topbar">
      <div class="crumbs">
        <a class="crumb" href=${base}>${share.title}</a>
        ${path.slice(share.scope === 'folder' ? 1 : 0).map((f) => html`<span class="crumb-sep">/</span><a class="crumb" href=${`${base}?f=${f.id}`}>${f.name}</a>`)}
      </div>
      <div class="topbar-actions muted-text small">${data.assets.length} ${data.assets.length === 1 ? 'file' : 'files'}${share.allowComments ? ' · click a file to review and comment' : ''}</div>
    </div>
    <div class="content">
      ${data.folders.length + data.assets.length === 0
        ? html`<p class="muted-text center-pad">Nothing has been shared here yet.</p>`
        : html`<${AssetGrid} folders=${sortItems(data.folders, 'name')} assets=${sortItems(data.assets, 'name')} showVersions=${share.showVersions}
            folderHref=${(id) => `${base}?f=${id}`} assetHref=${(id) => `${base}/a/${id}`} />`}
    </div>
  </div>`;
}
