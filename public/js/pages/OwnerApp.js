import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { html, api, useStore, route, navigate, toast, toastError, fmtBytes, cls, STATUSES } from '../lib.js';
import { Icon } from '../icons.js';
import { openMenu, promptDialog, confirmDialog, Spinner, EmptyState } from '../components/ui.js';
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
    const trash = r.path === '/trash';
    return html`<div class="layout">
      <${Sidebar} projectId=${m?.[1]} session=${session} trash=${trash} />
      <main class="main">${m ? html`<${ProjectView} key=${m[1]} projectId=${m[1]} folderId=${r.query.get('f')} />` : trash ? html`<${TrashPage} />` : html`<${Home} />`}</main>
      <${UploadTray} assetHref=${assetHref} />
    </div>`;
  }
  return html`<div class="full">${page}<${UploadTray} assetHref=${assetHref} /></div>`;
}

// ---------------- sidebar ----------------
function Sidebar({ projectId, session, trash }) {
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
            ${p.cleanup?.state === 'warning' && html`<span class="side-clock" title=${`Will be deleted on ${shortDate(p.cleanup.deleteAt)} unless you keep it`}><${Icon} name="clock" size=${13} /></span>`}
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
        <a class=${cls('side-btn', trash && 'active')} href="/trash"><${Icon} name="trash" size=${16} />Recently deleted${ov?.trash.count > 0 && html`<span class="side-btn-count">${ov.trash.count}</span>`}</a>
        <button class="side-btn" onClick=${() => openSettings(refreshOverview)}><${Icon} name="settings" size=${16} />Settings</button>
        <button class="side-btn" onClick=${logout} title=${session.ownerEmail || ''}><${Icon} name="logout" size=${16} />Sign out</button>
      </div>
    </div>
  </aside>`;
}
const projectColor = (id) => ['#6c5cff', '#ff6b8b', '#2ec4b6', '#ff9f1c', '#3a86ff', '#8ac926', '#c77dff'][[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 7];

function Home() {
  const ov = useOverview();
  useEffect(() => {
    if (ov?.projects.length) navigate(`/p/${ov.projects[0].id}`, { replace: true });
  }, [ov]);
  if (!ov || ov.projects.length) return html`<div class="page-center"><${Spinner} size=${28} /></div>`;
  return html`<div class="page-center"><${EmptyState} icon="film" title=${ov.trash.count ? 'No projects' : 'Welcome to Cutroom'}>
    <p>Create a project, upload your cuts, and send clients a review link. They can comment on exact frames, draw on the picture and approve, without an account.</p>
    <button class="btn btn-primary" onClick=${async () => {
      const name = await promptDialog({ title: 'New project', label: 'Project name', placeholder: 'e.g. Smith Wedding 2026', confirmLabel: 'Create project' });
      if (!name) return;
      const { id } = await api('/api/projects', { method: 'POST', body: { name } });
      await refreshOverview();
      navigate(`/p/${id}`);
    }}><${Icon} name="plus" size=${16} />New project</button>
  </${EmptyState}></div>`;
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

  return html`<div class=${cls('project', dropActive && 'drop-active')} ...${dropProps}>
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
