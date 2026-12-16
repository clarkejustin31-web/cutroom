import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { html, api, useStore, route, navigate, toast, toastError, fmtBytes, cls, STATUSES, timeAgo, fullDate } from '../lib.js';
import { Icon } from '../icons.js';
import { openMenu, promptDialog, confirmDialog, Spinner, EmptyState, Avatar, StatusPill, kindIcon } from '../components/ui.js';
import { AssetGrid, sortItems, SORT_LABELS, useFileDrop } from '../components/Browser.js';
import { ReviewPlayer } from '../components/Player.js';
import { ComparePage } from '../components/Compare.js';
import { UploadTray } from '../components/UploadTray.js';
import { openShareDialog, openLinksManager, pickFolder, openVersionManager, openSettings } from '../components/Dialogs.js';
import { queueUploads, onUploaded } from '../uploader.js';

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
    return html`<div class="layout">
      <${Sidebar} projectId=${m?.[1]} session=${session} />
      <main class="main">${m ? html`<${ProjectView} key=${m[1]} projectId=${m[1]} folderId=${r.query.get('f')} />` : html`<${Home} />`}</main>
      <${UploadTray} assetHref=${assetHref} />
    </div>`;
  }
  return html`<div class="full">${page}<${UploadTray} assetHref=${assetHref} /></div>`;
}

// ---------------- sidebar ----------------
function Sidebar({ projectId, session }) {
  const ov = useOverview();
  const newProject = async () => {
    const name = await promptDialog({ title: 'New project', label: 'Project name', placeholder: 'e.g. Smith Wedding 2026', confirmLabel: 'Create project' });
    if (!name) return;
    try {
      const { id } = await api('/api/projects', { method: 'POST', body: { name } });
      await refreshOverview();
      navigate(`/p/${id}`);
    } catch (e) {
      toastError(e);
    }
  };
  const st = ov?.storage;
  const pct = st ? Math.min(100, ((st.used + st.reserved) / st.limit) * 100) : 0;
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' });
    location.href = '/';
  };
  return html`<aside class="sidebar">
    <a class="brand" href="/"><img src="/favicon.svg" alt="" width="26" height="26" />Cutroom</a>
    <div class="side-section">
      <div class="side-head"><span>Projects</span><button class="icon-btn sm" onClick=${newProject} title="New project" aria-label="New project"><${Icon} name="plus" size=${16} /></button></div>
      <nav class="side-list">
        ${!ov && html`<div class="center-pad"><${Spinner} size=${18} /></div>`}
        ${ov?.projects.map(
          (p) => html`<a key=${p.id} href=${`/p/${p.id}`} class=${cls('side-item', p.id === projectId && 'active')}>
            <span class="side-dot" style=${`background:${projectColor(p.id)}`}></span><span class="side-name">${p.name}</span>
            ${p.unseen > 0 && html`<span class="count" title=${`${p.unseen} new from reviewers`}>${p.unseen}</span>`}
          </a>`
        )}
        ${ov && !ov.projects.length && html`<button class="side-empty" onClick=${newProject}><${Icon} name="plus" size=${15} />Create your first project</button>`}
      </nav>
    </div>
    <div class="side-foot">
      ${st &&
      html`<div class="storage" title="Your Cutroom storage allowance">
        <div class="storage-row"><span>Storage</span><span>${fmtBytes(st.used + st.reserved)} / ${fmtBytes(st.limit)}</span></div>
        <div class="meter"><div style=${`width:${pct}%`} class=${pct > 90 ? 'hot' : ''}></div></div>
      </div>`}
      <div class="side-actions">
        <button class="side-btn" onClick=${() => openSettings(refreshOverview)}><${Icon} name="settings" size=${16} />Settings</button>
        <button class="side-btn" onClick=${logout} title=${session.ownerEmail || ''}><${Icon} name="logout" size=${16} />Sign out</button>
      </div>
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

// ---------------- home: dashboard ----------------
function Home() {
  const ov = useOverview();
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
    return html`<div class="page-center"><${EmptyState} icon="film" title="Welcome to Cutroom">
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
  const first = (d.ownerName || '').split(' ')[0];
  const projects = [...ov.projects].sort((a, b) => (b.unseen > 0) - (a.unseen > 0) || b.updatedAt - a.updatedAt);

  return html`<div class="project dash">
    <div class="topbar">
      <div class="dash-title">
        <h1>${greeting()}${first && first !== 'Owner' ? `, ${first}` : ''}</h1>
        <p>${d.activeLinks ? `${d.activeLinks} active review link${d.activeLinks === 1 ? '' : 's'} · ${d.linkViews} view${d.linkViews === 1 ? '' : 's'}` : 'No active review links yet'}</p>
      </div>
      <div class="topbar-actions"><button class="btn btn-primary" onClick=${createProject}><${Icon} name="plus" size=${16} />New project</button></div>
    </div>
    <div class="content dash-body">
      <section class="dash-stats">
        ${tiles.map(
          (t) => html`<div class=${cls('stat', t.accent && 'stat-hot')} style=${t.color ? `--c:${t.color}` : ''} title=${t.hint || ''}>
            <div class="stat-icon"><${Icon} name=${t.icon} size=${18} /></div>
            <div><div class="stat-value">${t.value}</div><div class="stat-label">${t.label}</div></div>
          </div>`
        )}
      </section>

      <div class="dash-cols">
        <section class="dash-panel">
          <div class="dash-head"><h2>Recent feedback</h2></div>
          ${!d.comments.length &&
          html`<div class="dash-empty"><${Icon} name="link" size=${20} /><p>No feedback yet. Open a project, choose <b>Share</b>, and send your client the link.</p></div>`}
          <ul class="feed">
            ${d.comments.map(
              (c) => html`<li key=${c.id}>
                <a class=${cls('feed-item', !c.seen && 'unread')} href=${assetHref(c.assetId, c.versionId)}>
                  <${Avatar} name=${c.author} size=${30} />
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
        </section>

        <section class="dash-panel">
          <div class="dash-head"><h2>Projects</h2><span class="muted-text">${projects.length}</span></div>
          <ul class="proj-list">
            ${projects.map(
              (p) => html`<li key=${p.id}><a class="proj-row" href=${`/p/${p.id}`}>
                <span class="proj-swatch" style=${`background:${projectColor(p.id)}`}></span>
                <span class="proj-name">${p.name}</span>
                ${p.unseen > 0 && html`<span class="count" title=${`${p.unseen} new from reviewers`}>${p.unseen}</span>`}
                <span class="proj-meta">${p.assetCount} file${p.assetCount === 1 ? '' : 's'} · ${fmtBytes(p.size)} · ${timeAgo(p.updatedAt)}</span>
              </a></li>`
            )}
          </ul>
        </section>
      </div>

      ${d.uploads.length > 0 &&
      html`<section class="dash-panel dash-uploads">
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
      </section>`}
    </div>
  </div>`;
}

// ---------------- project browser ----------------
function ProjectView({ projectId, folderId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(() => localStorage.getItem('cutroom_gridsort') || 'newest');
  const [size, setSize] = useState(() => localStorage.getItem('cutroom_gridsize') || 'm');
  const reqRef = useRef(0);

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
  const [dropActive, dropProps] = useFileDrop((files) => upload(files));

  if (error) return html`<div class="page-center"><${EmptyState} icon="alert" title="Couldn't open this project"><p>${error.message}</p><a class="btn" href="/">Go home</a></${EmptyState}></div>`;
  if (!data) return html`<div class="page-center"><${Spinner} size=${28} /></div>`;

  const project = data.project;
  const act = async (fn, okMsg) => {
    try {
      await fn();
      if (okMsg) toast(okMsg, 'success');
      await load();
      refreshOverview();
    } catch (e) {
      toastError(e);
    }
  };

  const dnd = {
    onFilesToFolder: (files, fid) => upload(files, { folderId: fid }),
    onFilesToAsset: (files, a) => {
      upload(files, { assetId: a.id });
      toast(`Uploading as a new version of “${a.name}”`);
    },
    onStack: (src, target) => act(() => api(`/api/assets/${target.id}/stack`, { method: 'POST', body: { sourceId: src.id } }), `Stacked “${src.name}” on top as a new version`),
    onMoveToFolder: (aid, fid) => act(() => api(`/api/assets/${aid}`, { method: 'PATCH', body: { folderId: fid } }), 'Moved'),
  };

  const assetMenu = (e, a, pos) =>
    openMenu(
      e.currentTarget,
      [
        { label: 'Open', icon: 'eye', onClick: () => navigate(assetHref(a.id)) },
        { label: 'Share review link', icon: 'link', onClick: () => openShareDialog({ projectId, scope: 'asset', id: a.id, name: a.name }) },
        { label: 'Upload new version', icon: 'upload', onClick: async () => upload(await pickFiles({ multiple: false }), { assetId: a.id }) },
        a.versionCount > 1 && { label: `Manage versions (${a.versionCount})`, icon: 'layers', onClick: async () => (await openVersionManager(a, (await api(`/api/assets/${a.id}`)).versions), load(), refreshOverview()) },
        { label: 'Rename', icon: 'pencil', onClick: async () => {
            const name = await promptDialog({ title: 'Rename', label: 'Name', value: a.name });
            if (name) act(() => api(`/api/assets/${a.id}`, { method: 'PATCH', body: { name } }));
          } },
        { label: 'Move to…', icon: 'move', onClick: async () => {
            const r = await pickFolder({ projectId, projectName: project.name, current: a.folderId });
            if (r) act(() => api(`/api/assets/${a.id}`, { method: 'PATCH', body: { folderId: r.folderId } }), 'Moved');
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
              act(() => api(`/api/assets/${a.id}`, { method: 'DELETE' }), 'Deleted');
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
            if (r) act(() => api(`/api/folders/${f.id}`, { method: 'PATCH', body: { parentId: r.folderId } }), 'Moved');
          } },
        { divider: true },
        { label: 'Delete folder', icon: 'trash', danger: true, onClick: async () => {
            if (await confirmDialog({ title: `Delete “${f.name}”?`, message: 'Everything inside this folder will be deleted, including all versions and comments.', confirmLabel: 'Delete folder', danger: true }))
              act(() => api(`/api/folders/${f.id}`, { method: 'DELETE' }), 'Folder deleted');
          } },
      ],
      pos || { align: 'right' }
    );

  const projectMenu = (e) =>
    openMenu(e.currentTarget, [
      { label: 'Rename project', icon: 'pencil', onClick: async () => {
          const name = await promptDialog({ title: 'Rename project', label: 'Name', value: project.name });
          if (name) act(() => api(`/api/projects/${projectId}`, { method: 'PATCH', body: { name } }));
        } },
      { label: 'Review links', icon: 'link', onClick: () => openLinksManager(projectId, project.name) },
      { divider: true },
      { label: 'Delete project', icon: 'trash', danger: true, onClick: async () => {
          const typed = await promptDialog({ title: 'Delete project', label: `Type the project name to confirm. Everything in “${project.name}” will be deleted.`, confirmLabel: 'Delete project' });
          if (typed === undefined) return;
          if (typed !== project.name) return toast('The name did not match, nothing was deleted', 'error');
          try {
            await api(`/api/projects/${projectId}`, { method: 'DELETE' });
            toast('Project deleted', 'success');
            await refreshOverview();
            navigate('/');
          } catch (err) {
            toastError(err);
          }
        } },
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

  return html`<div class=${cls('project', dropActive && 'drop-active')} ...${dropProps}>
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
              ...[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([k, l]) => ({ label: l, checked: size === k, onClick: () => (localStorage.setItem('cutroom_gridsize', k), setSize(k)) })),
            ],
            { align: 'right' }
          )}>${SORT_LABELS[sort]}<${Icon} name="chevDown" size=${14} /></button>
        <button class="btn btn-sm" onClick=${() => openLinksManager(projectId, project.name)} title="Review links for this project"><${Icon} name="link" size=${15} />Links</button>
        <button class="btn btn-sm" onClick=${() => openShareDialog(folderId ? { projectId, scope: 'folder', id: folderId, name: current.name } : { projectId, scope: 'project', id: null, name: project.name })}>Share</button>
        <button class="icon-btn" onClick=${newFolder} title="New folder" aria-label="New folder"><${Icon} name="folderPlus" size=${19} /></button>
        <button class="btn btn-primary btn-sm" onClick=${async () => upload(await pickFiles())}><${Icon} name="upload" size=${15} />Upload</button>
      </div>
    </div>
    <div class="content">
      ${folders.length + assets.length === 0
        ? q
          ? html`<p class="muted-text center-pad">Nothing matches “${query}”.</p>`
          : html`<button class="dropzone" onClick=${async () => upload(await pickFiles())}>
              <${Icon} name="upload" size=${34} />
              <h3>Drop videos here to upload</h3>
              <p>or click to choose files. Drop a file onto an existing card to add it as a new version.</p>
            </button>`
        : html`<${AssetGrid} folders=${folders} assets=${assets} size=${size} folderHref=${(id) => `/p/${projectId}?f=${id}`} assetHref=${(id) => assetHref(id)}
            dnd=${dnd} assetMenu=${assetMenu} folderMenu=${folderMenu} />`}
    </div>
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
    setCompleted: (id, completed) => api(`/api/comments/${id}`, { method: 'PATCH', body: { completed } }),
    markSeen: (vid) => api(`/api/versions/${vid}/seen`, { method: 'POST' }).then(refreshOverview),
    setStatus: (aid, status) => api(`/api/assets/${aid}`, { method: 'PATCH', body: { status } }),
    statusMenu: (anchor, current, pick) => openMenu(anchor, STATUSES.map((s) => ({ label: s.label, color: s.color, checked: s.id === current, onClick: () => pick(s.id) })), { align: 'right' }),
    setFps: (vid, fps) => api(`/api/versions/${vid}`, { method: 'PATCH', body: { fps } }),
    identity: () => session.ownerName,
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
