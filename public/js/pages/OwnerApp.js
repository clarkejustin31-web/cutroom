import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { html, api, useStore, route, navigate, toast, toastError, fmtBytes, cls, STATUSES, timeAgo, fullDate, prefs, setPrefs, me, DASH_SECTIONS, useMedia } from '../lib.js';
import { Icon } from '../icons.js';
import { openMenu, promptDialog, confirmDialog, Spinner, EmptyState, Avatar, StatusPill, kindIcon, openDialog, ModalHeader } from '../components/ui.js';
import { AssetGrid, sortItems, SORT_LABELS, useFileDrop, animateOut } from '../components/Browser.js';
import { ReviewPlayer } from '../components/Player.js';
import { ComparePage } from '../components/Compare.js';
import { UploadTray, TransfersButton } from '../components/UploadTray.js';
import { openShareDialog, openLinksManager, pickFolder, openVersionManager } from '../components/Dialogs.js';
import { Bell, NotificationsPage, NotificationsPanel, setUnread } from '../components/Notifications.js';
import { SettingsPage, DashboardLayoutEditor } from './Settings.js';
import { queueUploads, onUploaded, uploadStore } from '../uploader.js';
import { uploadItems, pickFolderFromComputer } from '../folderUpload.js';

const overviewStore = { listeners: new Set(), data: null };
async function refreshOverview() {
  try {
    overviewStore.data = await api('/api/overview');
    overviewStore.listeners.forEach((f) => f(overviewStore.data));
  } catch (e) {
    if (e.status === 401) location.reload();
  }
}
function useOverview() {
  const [d, setD] = useState(overviewStore.data);
  useEffect(() => {
    overviewStore.listeners.add(setD);
    if (!overviewStore.data) refreshOverview();
    return () => overviewStore.listeners.delete(setD);
  }, []);
  return d;
}

function pickFiles({ multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple });
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

const assetHref = (id, vid) => `/a/${id}${vid ? `?v=${vid}` : ''}`;

export function OwnerApp({ session }) {
  const r = useStore(route);
  const narrow = useMedia('(max-width: 1000px)');
  const collapsed = useStore(prefs).sidebar.collapsed || narrow;
  useEffect(() => onUploaded(() => refreshOverview()), []);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && refreshOverview(), 30000);
    return () => clearInterval(t);
  }, []);

  let m;
  let page;
  if ((m = r.path.match(/^\/a\/([\w-]+)$/))) {
    page = html`<${OwnerPlayer} assetId=${m[1]} versionId=${r.query.get('v')} session=${session} />`;
  } else if ((m = r.path.match(/^\/compare\/([\w-]+)$/))) {
    page = html`<${ComparePage} adapter=${ownerAdapter(session)} assetId=${m[1]} a=${r.query.get('a')} b=${r.query.get('b')} />`;
  } else {
    m = r.path.match(/^\/p\/([\w-]+)$/);
    const set = r.path.match(/^\/settings(?:\/([\w-]+))?$/);
    let main;
    if (m) main = html`<${ProjectView} key=${m[1]} projectId=${m[1]} folderId=${r.query.get('f')} />`;
    else if (set) main = html`<${SettingsPage} tab=${set[1]} session=${session} onChanged=${refreshOverview} />`;
    else if (r.path === '/notifications') main = html`<${NotificationsPage} />`;
    else if (r.path === '/trash') main = html`<${TrashPage} />`;
    else main = html`<${Home} />`;
    return html`<div class=${cls('layout', collapsed && 'side-collapsed')}>
      <${Sidebar} projectId=${m?.[1]} session=${session} trash=${r.path === '/trash'} />
      <main class="main">${main}</main>
      <${UploadTray} assetHref=${assetHref} />
    </div>`;
  }
  return html`<div class="full">${page}<${UploadTray} assetHref=${assetHref} /></div>`;
}

// ---------------- sidebar ----------------
const SORTERS = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  recent: (a, b) => b.updatedAt - a.updatedAt,
  created: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
};
const setSidebar = (v) => setPrefs((cur) => ({ ...cur, sidebar: { ...cur.sidebar, ...(typeof v === 'function' ? v(cur.sidebar) : v) } }));
const togglePin = (id) => setSidebar((sb) => ({ pinned: sb.pinned.includes(id) ? sb.pinned.filter((x) => x !== id) : [...sb.pinned, id] }));

function Sidebar({ projectId, session, trash }) {
  const ov = useOverview();
  const p = useStore(prefs);
  const who = useStore(me);
  useEffect(() => {
    if (ov) setUnread(ov.notificationsUnread || 0);
  }, [ov]);
  const narrow = useMedia('(max-width: 1000px)');
  const collapsed = p.sidebar.collapsed || narrow;
  const pinned = new Set(p.sidebar.pinned);
  const projects = ov ? [...ov.projects].sort((a, b) => pinned.has(b.id) - pinned.has(a.id) || SORTERS[p.sidebar.sort](a, b)) : [];
  const st = ov?.storage;
  const pct = st ? Math.min(100, ((st.used + st.reserved) / st.limit) * 100) : 0;
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' });
    location.href = '/';
  };
  const projectMenu = (e, proj) => {
    e.preventDefault();
    openMenu(e.currentTarget, [
      { label: pinned.has(proj.id) ? 'Unpin' : 'Pin to top', icon: 'pin', onClick: () => togglePin(proj.id) },
      { label: 'Open', icon: 'folder', onClick: () => navigate(`/p/${proj.id}`) },
      { label: 'Share', icon: 'link', onClick: () => openShareDialog({ projectId: proj.id, scope: 'project', id: null, name: proj.name }) },
    ], { x: e.clientX, y: e.clientY });
  };
  const sortMenu = (e) =>
    openMenu(e.currentTarget, [
      { header: 'Order projects by' },
      ...[['name', 'Name'], ['recent', 'Recent activity'], ['created', 'Newest first']].map(([k, l]) => ({ label: l, checked: p.sidebar.sort === k, onClick: () => setSidebar({ sort: k }) })),
      { divider: true },
      { label: 'Right-click a project to pin it', disabled: true },
    ], { align: 'right' });
  const accountMenu = (e) =>
    openMenu(e.currentTarget, [
      session.ownerEmail && { header: session.ownerEmail },
      { label: 'Profile', icon: 'user', onClick: () => navigate('/settings/profile') },
      { label: 'Appearance & layout', icon: 'palette', onClick: () => navigate('/settings/appearance') },
      { label: 'Notifications', icon: 'bell', onClick: () => navigate('/settings/notifications') },
      { label: 'Storage', icon: 'drive', onClick: () => navigate('/settings/storage') },
      { divider: true },
      { label: 'Sign out', icon: 'logout', onClick: logout },
    ], { align: collapsed ? 'left' : 'right' });

  return html`<aside class=${cls('sidebar', collapsed && 'collapsed')}>
    <div class="side-top">
      <a class="brand" href="/" title="Home"><img src="/icon-96.png" alt="" width="26" height="26" /><span class="brand-name">Cutroom</span></a>
      <${Bell} />
    </div>
    <div class="side-section">
      <div class="side-head">
        <span class="side-head-label">Projects</span>
        <span class="side-head-actions">
          <button class="icon-btn sm side-hide-c" onClick=${sortMenu} title="Order projects" aria-label="Order projects"><${Icon} name="list" size=${15} /></button>
          <button class="icon-btn sm" onClick=${createProject} title="New project" aria-label="New project"><${Icon} name="plus" size=${16} /></button>
        </span>
      </div>
      <nav class="side-list">
        ${!ov && html`<div class="center-pad"><${Spinner} size=${18} /></div>`}
        ${projects.map(
          (proj) => html`<a key=${proj.id} href=${`/p/${proj.id}`} class=${cls('side-item', proj.id === projectId && 'active')} title=${collapsed ? proj.name : undefined}
            onContextMenu=${(e) => projectMenu(e, proj)}>
            <span class="side-dot" style=${`background:${projectColor(proj.id)}`}>${collapsed ? proj.name.trim().charAt(0).toUpperCase() : ''}</span>
            <span class="side-name">${proj.name}</span>
            ${pinned.has(proj.id) && html`<span class="side-pin" title="Pinned"><${Icon} name="pin" size=${12} /></span>`}
            ${proj.cleanup?.state === 'warning' && html`<span class="side-clock" title=${`Will be deleted on ${shortDate(proj.cleanup.deleteAt)} unless you keep it`}><${Icon} name="clock" size=${13} /></span>`}
            ${proj.unseen > 0 && html`<span class="count" title=${`${proj.unseen} new from reviewers`}>${proj.unseen}</span>`}
          </a>`
        )}
        ${ov && !ov.projects.length && html`<button class="side-empty" onClick=${createProject}><${Icon} name="plus" size=${15} /><span class="side-name">Create your first project</span></button>`}
      </nav>
    </div>
    <div class="side-foot">
      <${TransfersButton} collapsed=${collapsed} />
      ${st &&
      html`<div class="storage side-hide-c" title="Your Cutroom storage allowance">
        <div class="storage-row"><span>Storage</span><span>${fmtBytes(st.used + st.reserved)} / ${fmtBytes(st.limit)}</span></div>
        <div class="meter"><div style=${`width:${pct}%`} class=${pct > 90 ? 'hot' : ''}></div></div>
      </div>`}
      <a class=${cls('side-btn side-trash', trash && 'active')} href="/trash" title=${collapsed ? 'Recently deleted' : undefined}>
        <${Icon} name="trash" size=${16} /><span class="side-name">Recently deleted</span>${ov?.trash?.count > 0 && html`<span class="side-btn-count">${ov.trash.count}</span>`}
      </a>
      <button class="side-me" onClick=${accountMenu} aria-label="Account and settings" title=${collapsed ? who.name : undefined}>
        <${Avatar} name=${who.name || session.ownerName} src=${who.avatar} size=${30} />
        <span class="side-me-text"><b>${who.name || session.ownerName}</b><small>${who.title || 'Profile & settings'}</small></span>
        <span class="side-hide-c"><${Icon} name="settings" size=${16} /></span>
      </button>
      <button class="side-btn side-collapse" onClick=${() => setSidebar({ collapsed: !collapsed })} title=${collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        <${Icon} name="sidebar" size=${16} /><span class="side-name">Collapse</span>
      </button>
    </div>
  </aside>`;
}
const projectColor = (id) => ['#6c5cff', '#ff6b8b', '#2ec4b6', '#ff9f1c', '#3a86ff', '#8ac926', '#c77dff'][[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 7];

async function createProject() {
  const name = await promptDialog({ title: 'New project', label: 'Project name', placeholder: 'e.g. Smith Wedding 2026', confirmLabel: 'Create project' });
  if (!name) return;
  try {
    const { id } = await api('/api/projects', { method: 'POST', body: { name } });
    await refreshOverview();
    navigate(`/p/${id}`);
  } catch (e) {
    toastError(e);
  }
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

// Shortcuts from a project row on the dashboard.
function projectQuickMenu(e, p) {
  e.preventDefault();
  e.stopPropagation();
  openMenu(
    e.currentTarget,
    [
      { label: 'Open project', icon: 'folder', onClick: () => navigate(`/p/${p.id}`) },
      { label: 'New folder…', icon: 'folderPlus', onClick: async () => {
          const name = await promptDialog({ title: `New folder in “${p.name}”`, label: 'Folder name', confirmLabel: 'Create' });
          if (!name) return;
          try {
            await api('/api/folders', { method: 'POST', body: { projectId: p.id, name } });
            toast(`Folder “${name}” created`, 'success');
            refreshOverview();
          } catch (err) {
            toastError(err);
          }
        } },
      { label: 'Upload files…', icon: 'upload', onClick: async () => queueUploads(await pickFiles(), { projectId: p.id }) },
      { label: 'Upload a folder…', icon: 'folder', onClick: async () => uploadItems(await pickFolderFromComputer(), { projectId: p.id }) },
    ],
    { align: 'right' }
  );
}

// ---------------- home: dashboard ----------------
function Home() {
  const ov = useOverview();
  const layout = useStore(prefs).dashboard;
  const who = useStore(me);
  const [d, setD] = useState(null);
  const load = () => api('/api/dashboard').then(setD).catch((e) => e.status === 401 && location.reload());
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 30000);
    const off = onUploaded(() => load());
    return () => {
      clearInterval(t);
      off?.();
    };
  }, []);

  if (!ov || !d) return html`<div class="page-center"><${Spinner} size=${28} /></div>`;
  if (!ov.projects.length) {
    return html`<div class="page-center"><${EmptyState} icon="film" title=${ov.trash?.count ? 'No projects' : 'Welcome to Cutroom'}>
      <p>Create a project, upload your cuts, and send clients a review link. They can comment on exact frames, draw on the picture and approve, without an account.</p>
      <button class="btn btn-primary" onClick=${createProject}><${Icon} name="plus" size=${16} />New project</button>
    </${EmptyState}></div>`;
  }

  const sc = d.statusCounts;
  const tiles = [
    { label: 'Unread feedback', value: d.unseen, icon: 'comment', hint: 'New comments and decisions from reviewers', accent: d.unseen > 0 },
    { label: 'Changes requested', value: sc.changes || 0, icon: 'alert', color: '#ff5d5d' },
    { label: 'Needs review', value: sc.needs_review || 0, icon: 'eye', color: '#4f8cff' },
    { label: 'Approved', value: sc.approved || 0, icon: 'checkCircle', color: '#29c76f' },
  ];
  const first = (who.name || d.ownerName || '').split(' ')[0];
  const projects = [...ov.projects].sort((a, b) => (b.unseen > 0) - (a.unseen > 0) || b.updatedAt - a.updatedAt);

  const section = {
    stats: () => html`<section class="dash-stats" key="stats">
        ${tiles.map(
          (t) => html`<div class=${cls('stat', t.accent && 'stat-hot')} style=${t.color ? `--c:${t.color}` : ''} title=${t.hint || ''}>
            <div class="stat-icon"><${Icon} name=${t.icon} size=${18} /></div>
            <div><div class="stat-value">${t.value}</div><div class="stat-label">${t.label}</div></div>
          </div>`
        )}
      </section>`,
    activity: () => html`<${NotificationsPanel} key="activity" />`,
    feedback: () => html`<section class="dash-panel" key="feedback">
          <div class="dash-head"><h2>Recent feedback</h2></div>
          ${!d.comments.length &&
          html`<div class="dash-empty"><${Icon} name="link" size=${20} /><p>No feedback yet. Open a project, choose <b>Share</b>, and send your client the link.</p></div>`}
          <ul class="feed">
            ${d.comments.map(
              (c) => html`<li key=${c.id}>
                <a class=${cls('feed-item', !c.seen && 'unread')} href=${assetHref(c.assetId, c.versionId)}>
                  <${Avatar} name=${c.author} src=${c.authorAvatar} size=${30} />
                  <div class="feed-main">
                    <div class="feed-top">
                      <b>${c.author}</b>
                      ${c.kind === 'event'
                        ? html`<span class=${cls('feed-event', /approved/.test(c.body) ? 'ok' : 'bad')}>${c.body}</span>`
                        : html`<span class="feed-on">on</span>`}
                      <span class="feed-asset">${c.assetName}</span><span class="feed-v">V${c.version}</span>
                    </div>
                    ${c.kind !== 'event' && html`<p class="feed-body">${c.body}</p>`}
                    <div class="feed-meta">${c.projectName} · <span title=${fullDate(c.createdAt)}>${timeAgo(c.createdAt)}</span></div>
                  </div>
                  ${!c.seen && html`<span class="feed-dot" title="Unread"></span>`}
                </a>
              </li>`
            )}
          </ul>
        </section>`,
    projects: () => html`<section class="dash-panel" key="projects">
          <div class="dash-head"><h2>Projects</h2><span class="muted-text">${projects.length}</span></div>
          <ul class="proj-list">
            ${projects.map(
              (p) => html`<li key=${p.id}><a class="proj-row" href=${`/p/${p.id}`}>
                <span class="proj-swatch" style=${`background:${projectColor(p.id)}`}></span>
                <span class="proj-name">${p.name}</span>
                ${p.cleanup?.state === 'warning' && html`<span class="side-clock" title=${`Will be deleted on ${shortDate(p.cleanup.deleteAt)} unless you keep it`}><${Icon} name="clock" size=${13} /></span>`}
                ${p.unseen > 0 && html`<span class="count" title=${`${p.unseen} new from reviewers`}>${p.unseen}</span>`}
                <button class="icon-btn sm proj-more" aria-label=${`Options for ${p.name}`} onClick=${(e) => projectQuickMenu(e, p)}><${Icon} name="more" size=${16} /></button>
                <span class="proj-meta">${p.assetCount} file${p.assetCount === 1 ? '' : 's'} · ${fmtBytes(p.size)} · ${timeAgo(p.updatedAt)}</span>
              </a></li>`
            )}
          </ul>
        </section>`,
    uploads: () =>
      d.uploads.length > 0 &&
      html`<section class="dash-panel dash-uploads" key="uploads">
        <div class="dash-head"><h2>Latest uploads</h2></div>
        <div class="grid grid-s">
          ${d.uploads.map(
            (u) => html`<a key=${u.versionId} class="card" href=${assetHref(u.assetId, u.versionId)}>
              <div class="thumb">
                ${u.thumb ? html`<img src=${u.thumb} alt="" loading="lazy" />` : html`<span class="thumb-icon"><${Icon} name=${kindIcon(u.kind)} size=${30} /></span>`}
                <span class="badge-version">V${u.version}</span>
              </div>
              <div class="card-info">
                <div class="card-title"><span class="dash-ellipsis">${u.assetName}</span></div>
                <div class="card-meta"><span class="dash-ellipsis">${u.projectName}</span><span>${timeAgo(u.createdAt)}</span></div>
                ${u.status !== 'none' && html`<div class="card-status"><${StatusPill} status=${u.status} small /></div>`}
              </div>
            </a>`
          )}
        </div>
      </section>`,
  };

  // Lay out the sections in the owner's order; two half-width sections in a row share it.
  const visible = layout.order.filter((k) => !layout.hidden.includes(k)).map((k) => [k, section[k]()]).filter(([, el]) => el);
  const rows = [];
  for (let i = 0; i < visible.length; i++) {
    const [k, el] = visible[i];
    const next = visible[i + 1];
    if (DASH_SECTIONS[k].width === 'half' && next && DASH_SECTIONS[next[0]].width === 'half') {
      rows.push(html`<div class="dash-cols" key=${k + next[0]}>${el}${next[1]}</div>`);
      i++;
    } else rows.push(el);
  }

  return html`<div class="project dash">
    <div class="topbar">
      <div class="dash-title">
        <h1>${greeting()}${first && first !== 'Owner' ? `, ${first}` : ''}</h1>
        <p>${d.activeLinks ? `${d.activeLinks} active review link${d.activeLinks === 1 ? '' : 's'} · ${d.linkViews} view${d.linkViews === 1 ? '' : 's'}` : 'No active review links yet'}</p>
      </div>
      <div class="topbar-actions">
        <button class="btn btn-quiet btn-sm" onClick=${customizeDashboard} title="Choose and reorder the sections on this page"><${Icon} name="grid" size=${15} />Customize</button>
        <button class="btn btn-primary" onClick=${createProject}><${Icon} name="plus" size=${16} />New project</button>
      </div>
    </div>
    <div class="content dash-body">
      <${CleanupBanner} />
      ${rows.length ? rows : html`<div class="dash-empty"><p>Every section is hidden.</p><button class="btn btn-sm" onClick=${customizeDashboard}>Customize</button></div>`}
    </div>
  </div>`;
}

const customizeDashboard = () =>
  openDialog((close) => html`<${ModalHeader} title="Customize home" close=${close} />
    <div class="modal-body"><${DashboardLayoutEditor} /></div>
    <div class="modal-foot"><a class="btn btn-quiet" href="/settings/appearance" onClick=${() => close()}>More layout options</a><button class="btn btn-primary" onClick=${() => close()}>Done</button></div>`);

// ---------------- project browser ----------------
function ProjectView({ projectId, folderId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(() => localStorage.getItem('cutroom_gridsort') || 'newest');
  const files = useStore(prefs).files;
  const setFiles = (v) => setPrefs((cur) => ({ ...cur, files: { ...cur.files, ...v } }));
  const reqRef = useRef(0);
  const transfers = useStore(uploadStore);

  // Files picked for a review link. Kept while you move between folders of this project.
  const [sel, setSel] = useState(() => new Map()); // asset id -> name
  const [selectMode, setSelectMode] = useState(false);
  const lastPick = useRef(null);
  const selecting = selectMode || sel.size > 0;
  const clearSel = () => {
    setSel(new Map());
    setSelectMode(false);
    lastPick.current = null;
  };
  useEffect(clearSel, [projectId]);
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('.modal') && clearSel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selecting]);

  const load = async () => {
    const n = ++reqRef.current;
    try {
      const d = await api(`/api/projects/${projectId}/contents${folderId ? `?folder=${folderId}` : ''}`);
      if (n === reqRef.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === reqRef.current) setError(e);
    }
  };
  useEffect(() => {
    load();
  }, [projectId, folderId]);
  useEffect(
    () =>
      onUploaded((ev) => {
        if (ev.projectId === projectId) load();
      }),
    [projectId, folderId]
  );
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 30000);
    return () => clearInterval(t);
  }, [projectId, folderId]);

  const upload = (files, opts = {}) => {
    if (!files?.length) return;
    queueUploads(files, { projectId, folderId: opts.folderId !== undefined ? opts.folderId : folderId, assetId: opts.assetId || null });
  };
  // Files and whole folders (subfolders are recreated) dropped or picked from the computer.
  const uploadTree = async (items, fid = folderId) => {
    await uploadItems(items, { projectId, folderId: fid });
    load();
  };
  const [dropActive, dropProps] = useFileDrop(async (read) => uploadTree(await read()));

  if (error) return html`<div class="page-center"><${EmptyState} icon="alert" title="Couldn't open this project"><p>${error.message}</p><a class="btn" href="/">Go home</a></${EmptyState}></div>`;
  if (!data) return html`<div class="page-center"><${Spinner} size=${28} /></div>`;

  const project = data.project;
  // leaving: cards ("a:id" / "f:id") that fade out once the change succeeds, before the grid reloads.
  const act = async (fn, okMsg, leaving = []) => {
    try {
      await fn();
      const anims = await Promise.all(leaving.map(animateOut));
      if (okMsg) toast(okMsg, 'success');
      await load();
      anims.forEach((a) => a?.cancel());
      refreshOverview();
    } catch (e) {
      toastError(e);
    }
  };
  const here = (fid) => (fid ?? null) === (folderId ?? null);

  const dnd = {
    onFilesToFolder: async (read, fid) => uploadTree(await read(), fid),
    onFilesToAsset: (files, a) => {
      upload(files, { assetId: a.id });
      toast(`Uploading as a new version of “${a.name}”`);
    },
    onStack: (src, target) => act(() => api(`/api/assets/${target.id}/stack`, { method: 'POST', body: { sourceId: src.id } }), `Stacked “${src.name}” on top as a new version`, ['a:' + src.id]),
    onMoveToFolder: (aid, fid) => act(() => api(`/api/assets/${aid}`, { method: 'PATCH', body: { folderId: fid } }), 'Moved', here(fid) ? [] : ['a:' + aid]),
  };

  const assetMenu = (e, a, pos) =>
    openMenu(
      e.currentTarget,
      [
        { label: 'Open', icon: 'eye', onClick: () => navigate(assetHref(a.id)) },
        { label: 'Share review link', icon: 'link', onClick: () => openShareDialog({ projectId, scope: 'asset', id: a.id, name: a.name }) },
        { label: sel.has(a.id) ? 'Deselect' : 'Select', icon: 'checkSquare', onClick: () => selection.toggle(a) },
        { label: 'Upload new version', icon: 'upload', onClick: async () => upload(await pickFiles({ multiple: false }), { assetId: a.id }) },
        a.versionCount > 1 && { label: `Manage versions (${a.versionCount})`, icon: 'layers', onClick: async () => (await openVersionManager(a, (await api(`/api/assets/${a.id}`)).versions), load(), refreshOverview()) },
        { label: 'Rename', icon: 'pencil', onClick: async () => {
            const name = await promptDialog({ title: 'Rename', label: 'Name', value: a.name });
            if (name) act(() => api(`/api/assets/${a.id}`, { method: 'PATCH', body: { name } }));
          } },
        { label: 'Move to…', icon: 'move', onClick: async () => {
            const r = await pickFolder({ projectId, projectName: project.name, current: a.folderId });
            if (r) act(() => api(`/api/assets/${a.id}`, { method: 'PATCH', body: { folderId: r.folderId } }), 'Moved', here(r.folderId) ? [] : ['a:' + a.id]);
          } },
        { label: 'Download', icon: 'download', onClick: async () => {
            const d = await api(`/api/assets/${a.id}`);
            const v = d.versions[d.versions.length - 1];
            if (v.download) location.href = v.download;
          } },
        { divider: true },
        { header: 'Status' },
        ...STATUSES.map((s) => ({ label: s.label, color: s.color, checked: a.status === s.id, onClick: () => act(() => api(`/api/assets/${a.id}`, { method: 'PATCH', body: { status: s.id } })) })),
        { divider: true },
        { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
            if (await confirmDialog({ title: `Delete “${a.name}”?`, message: `${a.versionCount > 1 ? `All ${a.versionCount} versions` : 'The file'} and every comment will be deleted. Files go to your Google Drive trash.`, confirmLabel: 'Delete', danger: true }))
              act(() => api(`/api/assets/${a.id}`, { method: 'DELETE' }), 'Deleted', ['a:' + a.id]);
          } },
      ],
      pos || { align: 'right' }
    );

  const folderMenu = (e, f, pos) =>
    openMenu(
      e.currentTarget,
      [
        { label: 'Open', icon: 'folder', onClick: () => navigate(`/p/${projectId}?f=${f.id}`) },
        { label: 'Share folder', icon: 'link', onClick: () => openShareDialog({ projectId, scope: 'folder', id: f.id, name: f.name }) },
        { label: 'Rename', icon: 'pencil', onClick: async () => {
            const name = await promptDialog({ title: 'Rename folder', label: 'Name', value: f.name });
            if (name) act(() => api(`/api/folders/${f.id}`, { method: 'PATCH', body: { name } }));
          } },
        { label: 'Move to…', icon: 'move', onClick: async () => {
            const r = await pickFolder({ projectId, projectName: project.name, current: f.parentId, excludeId: f.id });
            if (r) act(() => api(`/api/folders/${f.id}`, { method: 'PATCH', body: { parentId: r.folderId } }), 'Moved', here(r.folderId) ? [] : ['f:' + f.id]);
          } },
        { divider: true },
        { label: 'Delete folder', icon: 'trash', danger: true, onClick: async () => {
            if (await confirmDialog({ title: `Delete “${f.name}”?`, message: 'Everything inside this folder will be deleted, including all versions and comments.', confirmLabel: 'Delete folder', danger: true }))
              act(() => api(`/api/folders/${f.id}`, { method: 'DELETE' }), 'Folder deleted', ['f:' + f.id]);
          } },
      ],
      pos || { align: 'right' }
    );

  const kept = !!overviewStore.data?.projects.find((p) => p.id === projectId)?.keepForever;
  const projectMenu = (e) =>
    openMenu(e.currentTarget, [
      { label: 'Rename project', icon: 'pencil', onClick: async () => {
          const name = await promptDialog({ title: 'Rename project', label: 'Name', value: project.name });
          if (name) act(() => api(`/api/projects/${projectId}`, { method: 'PATCH', body: { name } }));
        } },
      { label: 'Review links', icon: 'link', onClick: () => openLinksManager(projectId, project.name) },
      { label: 'Never auto-delete', icon: 'lock', checked: kept, onClick: () =>
          act(() => api(`/api/projects/${projectId}`, { method: 'PATCH', body: { keepForever: !kept } }),
            kept ? 'This project can be auto-deleted again if it goes unused' : 'This project will never be auto-deleted') },
      { divider: true },
      { label: 'Delete project', icon: 'trash', danger: true, onClick: () => deleteProject({ id: projectId, name: project.name }, () => navigate('/')) },
    ]);

  const newFolder = async () => {
    const name = await promptDialog({ title: 'New folder', label: 'Folder name', confirmLabel: 'Create' });
    if (name) act(() => api('/api/folders', { method: 'POST', body: { projectId, parentId: folderId, name } }));
  };

  const q = query.trim().toLowerCase();
  const folders = sortItems(data.folders, sort === 'newest' || sort === 'oldest' || sort === 'updated' ? 'name' : sort).filter((f) => !q || f.name.toLowerCase().includes(q));
  const assets = sortItems(data.assets, sort).filter((a) => !q || a.name.toLowerCase().includes(q));
  const crumbs = [{ id: null, name: project.name }, ...data.path];
  const current = crumbs[crumbs.length - 1];

  // Uploads into this folder show in the grid as they happen: new files as small tiles that grow
  // into cards, new versions as a progress bar over the card they belong to.
  const shownIds = new Set(data.assets.map((a) => a.id));
  const mine = transfers.filter((u) => u.projectId === projectId && here(u.folderId));
  const pending = q ? [] : mine.filter((u) => u.newAsset && !(u.assetId && shownIds.has(u.assetId)));
  const versionUploads = new Map(mine.filter((u) => !u.newAsset && u.status !== 'done' && u.status !== 'failed').map((u) => [u.assetId, u]));
  const fresh = new Set(mine.filter((u) => u.newAsset && u.status === 'done').map((u) => u.assetId));

  const selection = {
    active: selecting,
    has: (id) => sel.has(id),
    // Shift-click selects everything between the last file you picked and this one.
    toggle: (a, e) => {
      const ids = assets.map((x) => x.id);
      const from = lastPick.current ? ids.indexOf(lastPick.current) : -1;
      setSel((cur) => {
        const next = new Map(cur);
        if (e?.shiftKey && from >= 0) {
          const to = ids.indexOf(a.id);
          for (const x of assets.slice(Math.min(from, to), Math.max(from, to) + 1)) next.set(x.id, x.name);
        } else if (next.has(a.id)) next.delete(a.id);
        else next.set(a.id, a.name);
        return next;
      });
      lastPick.current = a.id;
    },
  };
  const selectAll = () => setSel((cur) => new Map([...cur, ...assets.map((a) => [a.id, a.name])]));
  const sendForReview = async () => {
    const ids = [...sel.keys()];
    const n = ids.length;
    const target =
      n === 1
        ? { projectId, scope: 'asset', id: ids[0], name: sel.get(ids[0]) }
        : { projectId, scope: 'assets', ids, names: ids.map((id) => sel.get(id)), name: `${project.name}: ${n} files`, title: `Send ${n} files for review` };
    if (await openShareDialog(target)) clearSel();
  };

  return html`<div class=${cls('project', dropActive && 'drop-active', selecting && 'selecting')} ...${dropProps}>
    <${CleanupBanner} />
    <div class="topbar">
      <div class="crumbs">
        ${crumbs.map((c, i) =>
          i === crumbs.length - 1
            ? html`<span class="crumb current" key=${'c' + i}>${c.name}${i === 0 && html`<button class="icon-btn sm" onClick=${projectMenu} aria-label="Project options"><${Icon} name="chevDown" size=${15} /></button>`}</span>`
            : html`<${CrumbLink} key=${'c' + i} c=${c} projectId=${projectId} onDropAsset=${(aid) => dnd.onMoveToFolder(aid, c.id)} /><span class="crumb-sep">/</span>`
        )}
      </div>
      <div class="topbar-actions">
        <label class="search"><${Icon} name="search" size=${16} /><input placeholder="Search" value=${query} onInput=${(e) => setQuery(e.target.value)} /></label>
        <button class="btn btn-quiet btn-sm" onClick=${(e) =>
          openMenu(
            e.currentTarget,
            [
              { header: 'Sort by' },
              ...Object.entries(SORT_LABELS).map(([k, l]) => ({ label: l, checked: sort === k, onClick: () => (localStorage.setItem('cutroom_gridsort', k), setSort(k)) })),
              { divider: true },
              { header: 'Card size' },
              ...[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([k, l]) => ({ label: l, checked: files.view === 'grid' && files.size === k, onClick: () => setFiles({ view: 'grid', size: k }) })),
            ],
            { align: 'right' }
          )}>${SORT_LABELS[sort]}<${Icon} name="chevDown" size=${14} /></button>
        <div class="segmented seg-icons" role="radiogroup" aria-label="Show files as">
          <button role="radio" aria-checked=${files.view === 'grid'} class=${cls(files.view === 'grid' && 'on')} onClick=${() => setFiles({ view: 'grid' })} title="Grid"><${Icon} name="grid" size=${15} /></button>
          <button role="radio" aria-checked=${files.view === 'list'} class=${cls(files.view === 'list' && 'on')} onClick=${() => setFiles({ view: 'list' })} title="List"><${Icon} name="list" size=${15} /></button>
        </div>
        ${(data.assets.length > 0 || selecting) &&
        html`<button class=${cls('btn btn-sm', selecting && 'on')} onClick=${() => (selecting ? clearSel() : setSelectMode(true))} title="Pick files to send for review together">
          <${Icon} name="checkSquare" size=${15} />${selecting ? 'Cancel' : 'Select'}</button>`}
        <button class="btn btn-sm" onClick=${() => openLinksManager(projectId, project.name)} title="Review links for this project"><${Icon} name="link" size=${15} />Links</button>
        <button class="btn btn-sm" onClick=${() => openShareDialog(folderId ? { projectId, scope: 'folder', id: folderId, name: current.name } : { projectId, scope: 'project', id: null, name: project.name })}>Share</button>
        <button class="btn btn-sm" onClick=${newFolder}><${Icon} name="folderPlus" size=${15} />New folder</button>
        <div class="btn-group">
          <button class="btn btn-primary btn-sm" onClick=${async () => upload(await pickFiles())}><${Icon} name="upload" size=${15} />Upload</button>
          <button class="btn btn-primary btn-sm btn-caret" aria-label="More upload options" onClick=${(e) =>
            openMenu(e.currentTarget, [
              { label: 'Upload files…', icon: 'file', onClick: async () => upload(await pickFiles()) },
              { label: 'Upload a folder…', icon: 'folder', onClick: async () => uploadTree(await pickFolderFromComputer()) },
            ], { align: 'right' })}><${Icon} name="chevDown" size=${14} /></button>
        </div>
      </div>
    </div>
    <div class="content">
      ${folders.length + assets.length + pending.length === 0
        ? q
          ? html`<p class="muted-text center-pad">Nothing matches “${query}”.</p>`
          : html`<button class="dropzone" onClick=${async () => upload(await pickFiles())}>
              <${Icon} name="upload" size=${34} />
              <h3>Drop videos or whole folders here</h3>
              <p>or click to choose files. Folders keep their subfolders. Drop a file onto an existing card to add it as a new version.</p>
            </button>`
        : html`<${AssetGrid} folders=${folders} assets=${assets} size=${files.view === 'list' ? 'list' : files.size} folderHref=${(id) => `/p/${projectId}?f=${id}`} assetHref=${(id) => assetHref(id)}
            dnd=${dnd} assetMenu=${assetMenu} folderMenu=${folderMenu} selection=${selection} pending=${pending} uploads=${versionUploads} fresh=${fresh} />`}
    </div>
    ${selecting &&
    html`<div class="select-bar" role="toolbar" aria-label="Selected files">
      <button class="icon-btn sm" onClick=${clearSel} aria-label="Clear selection" title="Clear (Esc)"><${Icon} name="x" size=${16} /></button>
      <span class="select-count">${sel.size ? `${sel.size} ${sel.size === 1 ? 'file' : 'files'} selected` : 'Click files to select them'}</span>
      ${assets.some((a) => !sel.has(a.id)) && html`<button class="btn btn-quiet btn-sm" onClick=${selectAll}>Select all</button>`}
      <button class="btn btn-primary btn-sm" disabled=${!sel.size} onClick=${sendForReview}><${Icon} name="send" size=${15} />Send for review</button>
    </div>`}
    ${dropActive && html`<div class="drop-banner"><${Icon} name="upload" size=${18} /><span>Drop to upload to <b>${current.name}</b>, or onto a card to add a new version</span></div>`}
  </div>`;
}

function CrumbLink({ c, projectId, onDropAsset }) {
  const [over, setOver] = useState(false);
  return html`<a class=${cls('crumb', over && 'drop-over')} href=${`/p/${projectId}${c.id ? `?f=${c.id}` : ''}`}
    onDragOver=${(e) => {
      if ([...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      setOver(true);
    }}
    onDragLeave=${() => setOver(false)}
    onDrop=${(e) => {
      if ([...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      setOver(false);
      const id = window.__cutroomDragAsset;
      if (id) onDropAsset(id);
    }}>${c.name}</a>`;
}

// ---------------- unused projects & recently deleted ----------------
const shortDate = (ts) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

async function deleteProject(p, after) {
  const ok = await confirmDialog({
    title: `Delete “${p.name}”?`,
    message: `It moves to Recently deleted, where you can restore it with all its files, versions, comments and review links for ${overviewStore.data?.autoDelete?.restoreDays || 30} days. Its review links stop working until then.`,
    confirmLabel: 'Delete project',
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/projects/${p.id}`, { method: 'DELETE' });
    toast(`“${p.name}” moved to Recently deleted`, 'success');
    await refreshOverview();
    after?.();
  } catch (err) {
    toastError(err);
  }
}

// Shown at the top of every page while a project is due to be auto-deleted.
function CleanupBanner() {
  const ov = useOverview();
  const due = (ov?.projects || []).filter((p) => p.cleanup?.state === 'warning').sort((a, b) => a.cleanup.deleteAt - b.cleanup.deleteAt);
  const unseen = due.filter((p) => !p.cleanup.seen).map((p) => p.id).join(',');
  useEffect(() => {
    // The countdown only starts once the reminder has actually been on screen.
    if (unseen) api('/api/cleanup/seen', { method: 'POST', body: { projectIds: unseen.split(',') } }).then(refreshOverview, () => {});
  }, [unseen]);
  if (!due.length) return null;
  const run = async (fn, msg) => {
    try {
      await fn();
      toast(msg, 'success');
      refreshOverview();
    } catch (e) {
      toastError(e);
    }
  };
  return html`<div class="cleanup-banner" role="status">
    <div class="cleanup-title"><${Icon} name="clock" size=${16} />${due.length === 1 ? 'A project you haven’t used in a while will be deleted soon' : `${due.length} projects you haven’t used in a while will be deleted soon`}</div>
    ${due.map(
      (p) => html`<div class="cleanup-row" key=${p.id}>
        <div class="cleanup-text">
          <a href=${`/p/${p.id}`}><b>${p.name}</b></a>
          <span>Not used for ${p.cleanup.idleDays} days. It will be deleted on <b>${shortDate(p.cleanup.deleteAt)}</b>${p.size ? ` to free ${fmtBytes(p.size)}` : ''}.</span>
        </div>
        <div class="cleanup-actions">
          <button class="btn btn-sm btn-primary" title="Restart the clock: it won't be due again for another ${ov.autoDelete.days} days" onClick=${() => run(() => api(`/api/projects/${p.id}/keep`, { method: 'POST' }), `Keeping “${p.name}”`)}>Keep</button>
          <button class="btn btn-sm" onClick=${() => run(() => api(`/api/projects/${p.id}`, { method: 'PATCH', body: { keepForever: true } }), `“${p.name}” will never be auto-deleted`)}>Never delete</button>
          <button class="btn btn-sm btn-quiet danger-text" onClick=${() => deleteProject(p, () => location.pathname === `/p/${p.id}` && navigate('/'))}>Delete now</button>
        </div>
      </div>`
    )}
  </div>`;
}

function TrashPage() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = () => api('/api/trash').then(setData, toastError);
  useEffect(() => {
    load();
  }, []);
  const restore = async (p) => {
    setBusy(p.id);
    try {
      await api(`/api/trash/${p.id}/restore`, { method: 'POST' });
      toast(`Restored “${p.name}”`, 'success');
      await refreshOverview();
      await load();
    } catch (e) {
      toastError(e);
    }
    setBusy(null);
  };
  const destroy = async (p) => {
    const ok = await confirmDialog({
      title: `Delete “${p.name}” forever?`,
      message: `${p.assetCount ? `Its ${p.assetCount} file${p.assetCount === 1 ? '' : 's'}${p.size ? ` (${fmtBytes(p.size)})` : ''} will be permanently deleted from your storage, along with` : 'This permanently deletes'} all comments and review links. This can’t be undone.`,
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (!ok) return;
    setBusy(p.id);
    try {
      await api(`/api/trash/${p.id}`, { method: 'DELETE' });
      toast(`“${p.name}” was permanently deleted`, 'success');
      await refreshOverview();
      await load();
    } catch (e) {
      toastError(e);
    }
    setBusy(null);
  };
  return html`<div class="project">
    <${CleanupBanner} />
    <div class="topbar"><div class="crumbs"><span class="crumb current">Recently deleted</span></div></div>
    <div class="content">
      ${!data
        ? html`<div class="center-pad"><${Spinner} /></div>`
        : !data.projects.length
        ? html`<div class="page-center"><${EmptyState} icon="trash" title="Nothing here"><p>Deleted projects stay here for ${data.restoreDays} days, so you can restore them if you need them again.</p></${EmptyState}></div>`
        : html`<p class="muted-text trash-intro">Projects here can be restored with all their files, versions, comments and review links. After ${data.restoreDays} days they are permanently deleted. Their space in Google Drive is freed when the files leave the Drive trash, or straight away with <b>Delete forever</b>.</p>
          <div class="trash-list">
            ${data.projects.map(
              (p) => html`<div class="trash-row" key=${p.id}>
                <div class="trash-text">
                  <b>${p.name}</b>
                  <span class="muted-text small">${p.assetCount} file${p.assetCount === 1 ? '' : 's'} · ${fmtBytes(p.size)} · ${p.deletedBy === 'auto' ? 'Deleted automatically (unused)' : 'Deleted by you'} on ${shortDate(p.deletedAt)}</span>
                </div>
                <span class=${cls('trash-days', p.daysLeft <= 3 && 'warn-text')}>${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left</span>
                <div class="cleanup-actions">
                  <button class="btn btn-sm btn-primary" disabled=${busy === p.id} onClick=${() => restore(p)}><${Icon} name="undo" size=${15} />Restore</button>
                  <button class="btn btn-sm btn-quiet danger-text" disabled=${busy === p.id} onClick=${() => destroy(p)}>Delete forever</button>
                </div>
              </div>`
            )}
          </div>`}
    </div>
  </div>`;
}

// ---------------- player (owner) ----------------
function ownerAdapter(session) {
  return {
    role: 'owner',
    canComment: true,
    canApprove: false,
    getAsset: (id) => api(`/api/assets/${id}`),
    listComments: (vid) => api(`/api/versions/${vid}/comments`),
    addComment: (vid, body) => api(`/api/versions/${vid}/comments`, { method: 'POST', body }),
    editComment: (id, body) => api(`/api/comments/${id}`, { method: 'PATCH', body: { body } }),
    deleteComment: (id) => api(`/api/comments/${id}`, { method: 'DELETE' }),
    likeComment: (id) => api(`/api/comments/${id}/like`, { method: 'POST' }),
    uploader: () => ({ name: me.get().name || session.ownerName || 'You', avatar: me.get().avatar }),
    saveNote: (vid, note) => api(`/api/versions/${vid}`, { method: 'PATCH', body: { note } }),
    watermark: () => null,
    setCompleted: (id, completed) => api(`/api/comments/${id}`, { method: 'PATCH', body: { completed } }),
    markSeen: (vid) => api(`/api/versions/${vid}/seen`, { method: 'POST' }).then(refreshOverview),
    setStatus: (aid, status) => api(`/api/assets/${aid}`, { method: 'PATCH', body: { status } }),
    statusMenu: (anchor, current, pick) => openMenu(anchor, STATUSES.map((s) => ({ label: s.label, color: s.color, checked: s.id === current, onClick: () => pick(s.id) })), { align: 'right' }),
    setFps: (vid, fps) => api(`/api/versions/${vid}`, { method: 'PATCH', body: { fps } }),
    identity: () => me.get().name || session.ownerName,
    ensureIdentity: async () => true,
    assetHref,
    compareHref: (aid, a, b) => `/compare/${aid}?a=${a}&b=${b}`,
    backHref: (asset) => (asset ? `/p/${asset.projectId}${asset.folderId ? `?f=${asset.folderId}` : ''}` : '/'),
    crumbs: (data) => html`<a href=${`/p/${data.project.id}`}>${data.project.name}</a>${data.path.map((f) => html` / <a href=${`/p/${data.project.id}?f=${f.id}`}>${f.name}</a>`)}`,
    share: (asset) => openShareDialog({ projectId: asset.projectId, scope: 'asset', id: asset.id, name: asset.name }),
    uploadVersion: async (asset) => {
      const files = await pickFiles({ multiple: false });
      if (!files.length) return;
      queueUploads(files, { projectId: asset.projectId, folderId: asset.folderId, assetId: asset.id });
      toast('Uploading new version… it will open when ready');
    },
    manageVersions: async (asset, versions, reload) => {
      const r = await openVersionManager(asset, versions);
      if (r === 'deleted') navigate(`/p/${asset.projectId}`);
      else {
        navigate(assetHref(asset.id), { replace: true });
        reload();
      }
    },
    exportComments: (vid, format, start = '') => {
      location.href = `/api/versions/${vid}/export?format=${format}&start=${encodeURIComponent(start)}`;
    },
  };
}

function OwnerPlayer({ assetId, versionId, session }) {
  const adapter = useMemo(() => ownerAdapter(session), []);
  const [key, setKey] = useState(0);
  useEffect(
    () =>
      onUploaded((ev) => {
        if (ev.asset.id === assetId) {
          navigate(assetHref(assetId), { replace: true });
          setKey((k) => k + 1);
          toast('New version is ready', 'success');
        }
      }),
    [assetId]
  );
  return html`<${ReviewPlayer} key=${assetId + ':' + key} adapter=${adapter} assetId=${assetId} versionId=${versionId} />`;
}
