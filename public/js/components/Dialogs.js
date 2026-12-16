import { useEffect, useState } from 'preact/hooks';
import { html, api, toast, toastError, copyText, fmtBytes, timeAgo, fullDate, cls } from '../lib.js';
import { Icon } from '../icons.js';
import { openDialog, ModalHeader, Toggle, Spinner, confirmDialog, openMenu } from './ui.js';

// ---------------- share / review link ----------------
const EXPIRY = [
  ['', 'Never'],
  [String(24 * 3600e3), '24 hours'],
  [String(7 * 24 * 3600e3), '7 days'],
  [String(30 * 24 * 3600e3), '30 days'],
];
const scopeLabel = (s) => (s.scope === 'project' ? 'Whole project' : s.scope === 'folder' ? `Folder: ${s.targetName || '(deleted)'}` : s.targetName || '(deleted)');

function ShareForm({ close, target, existing }) {
  const [f, setF] = useState(() =>
    existing
      ? { ...existing, password: '', usePassword: existing.hasPassword, expiry: 'keep' }
      : { name: target.name, allowComments: true, allowApprove: true, allowDownload: true, showVersions: true, usePassword: false, password: '', expiry: '' }
  );
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (f.usePassword && !f.password && !(existing && existing.hasPassword)) return toast('Enter a password, or turn the password off', 'error');
    setBusy(true);
    try {
      const body = { name: f.name, allowComments: f.allowComments, allowApprove: f.allowApprove, allowDownload: f.allowDownload, showVersions: f.showVersions };
      if (!f.usePassword) body.password = '';
      else if (f.password) body.password = f.password;
      if (f.expiry !== 'keep') body.expiresAt = f.expiry ? Date.now() + Number(f.expiry) : null;
      if (existing) {
        await api(`/api/shares/${existing.id}`, { method: 'PATCH', body });
        toast('Review link updated', 'success');
        close(true);
      } else {
        const { share } = await api('/api/shares', { method: 'POST', body: { ...body, projectId: target.projectId, scope: target.scope, targetId: target.id } });
        setCreated(share);
      }
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return html`<div class="modal-body">
      <div class="share-done"><${Icon} name="checkCircle" size=${30} /><h3>Your review link is ready</h3>
        <p class="muted-text">Anyone with this link${created.hasPassword ? ' and the password' : ''} can watch${created.allowComments ? ' and comment' : ''}. No account needed.</p></div>
      <div class="link-box"><input readonly value=${created.url} onFocus=${(e) => e.target.select()} /><button class="btn btn-primary" onClick=${() => copyText(created.url)}><${Icon} name="copy" size=${15} />Copy</button></div>
    </div>
    <div class="modal-foot"><a class="btn" href=${created.url} target="_blank" rel="noopener">Open as reviewer</a><button class="btn btn-primary" onClick=${() => close(true)}>Done</button></div>`;
  }

  return html`<form onSubmit=${submit}>
    <div class="modal-body">
      <label class="field"><span>Link name <em>(only you see this)</em></span><input value=${f.name} maxlength="120" onInput=${(e) => set('name')(e.target.value)} /></label>
      <div class="toggles">
        <${Toggle} label="Allow comments" hint="Reviewers can leave time-coded notes and drawings" checked=${f.allowComments} onChange=${set('allowComments')} />
        <${Toggle} label="Allow approvals" hint="Reviewers can approve or request changes" checked=${f.allowApprove} onChange=${set('allowApprove')} />
        <${Toggle} label="Allow downloads" hint="Reviewers can download the original files" checked=${f.allowDownload} onChange=${set('allowDownload')} />
        <${Toggle} label="Show all versions" hint="Off: reviewers only see the newest version" checked=${f.showVersions} onChange=${set('showVersions')} />
        <${Toggle} label="Password protect" checked=${f.usePassword} onChange=${set('usePassword')} />
      </div>
      ${f.usePassword && html`<label class="field"><span>Password${existing?.hasPassword ? ' (leave blank to keep the current one)' : ''}</span><input type="text" autocomplete="off" value=${f.password} maxlength="100" onInput=${(e) => set('password')(e.target.value)} /></label>`}
      <label class="field"><span>Link expires</span>
        <select value=${f.expiry} onChange=${(e) => set('expiry')(e.target.value)}>
          ${existing && html`<option value="keep">${existing.expiresAt ? `Keep (${fullDate(existing.expiresAt)})` : 'Keep (never)'}</option>`}
          ${EXPIRY.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
        </select>
      </label>
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${() => close(false)}>Cancel</button><button class="btn btn-primary" disabled=${busy}>${existing ? 'Save changes' : 'Create review link'}</button></div>
  </form>`;
}

// target: { projectId, scope: 'project'|'folder'|'asset', id, name }
export function openShareDialog(target) {
  return openDialog((close) => html`<${ModalHeader} title=${`Share “${target.name}”`} close=${close} /><${ShareForm} close=${close} target=${target} />`);
}
function editShare(share) {
  return openDialog((close) => html`<${ModalHeader} title="Edit review link" close=${close} /><${ShareForm} close=${close} existing=${share} />`);
}

function LinksManager({ projectId, projectName, close }) {
  const [list, setList] = useState(null);
  const load = () => api(`/api/shares?projectId=${projectId}`).then((r) => setList(r.shares)).catch(toastError);
  useEffect(load, []);
  const patch = async (s, body) => {
    try {
      await api(`/api/shares/${s.id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      toastError(e);
    }
  };
  const menu = (e, s) =>
    openMenu(
      e.currentTarget,
      [
        { label: 'Copy link', icon: 'copy', onClick: () => copyText(s.url) },
        { label: 'Open as reviewer', icon: 'eye', onClick: () => window.open(s.url, '_blank', 'noopener') },
        { label: 'Edit settings', icon: 'settings', onClick: async () => (await editShare(s)) && load() },
        { label: s.disabled ? 'Turn link back on' : 'Turn link off', icon: 'lock', onClick: () => patch(s, { disabled: !s.disabled }) },
        { divider: true },
        {
          label: 'Delete link',
          icon: 'trash',
          danger: true,
          onClick: async () => {
            if (await confirmDialog({ title: 'Delete review link?', message: 'People with this link will no longer be able to open it. Their comments stay.', confirmLabel: 'Delete', danger: true })) {
              await api(`/api/shares/${s.id}`, { method: 'DELETE' }).catch(toastError);
              load();
            }
          },
        },
      ],
      { align: 'right' }
    );
  return html`<${ModalHeader} title=${`Review links · ${projectName}`} close=${close}>
      <button class="btn btn-sm btn-primary" onClick=${async () => (await openShareDialog({ projectId, scope: 'project', id: null, name: projectName })) && load()}><${Icon} name="plus" size=${15} />Share project</button>
    </${ModalHeader}>
    <div class="modal-body links-body">
      ${!list ? html`<div class="center-pad"><${Spinner} /></div>` : !list.length ? html`<p class="muted-text center-pad">No review links yet. Use <b>Share</b> on a file, folder or the whole project.</p>` : null}
      ${list?.map(
        (s) => html`<div class=${cls('link-row', s.disabled && 'off')} key=${s.id}>
          <div class="lr-main">
            <div class="lr-name">${s.name}${s.hasPassword && html`<${Icon} name="lock" size=${13} />`}${s.disabled && html`<span class="badge">Off</span>`}${s.expiresAt && s.expiresAt < Date.now() && html`<span class="badge warn">Expired</span>`}</div>
            <div class="muted-text small">${scopeLabel(s)} · ${s.views} ${s.views === 1 ? 'view' : 'views'}${s.lastViewedAt ? ` · last opened ${timeAgo(s.lastViewedAt)}` : ''}${s.expiresAt ? ` · expires ${fullDate(s.expiresAt)}` : ''}</div>
          </div>
          <button class="btn btn-sm" onClick=${() => copyText(s.url)}><${Icon} name="copy" size=${14} />Copy</button>
          <button class="icon-btn sm" onClick=${(e) => menu(e, s)} aria-label="Link options"><${Icon} name="more" size=${16} /></button>
        </div>`
      )}
    </div>`;
}
export const openLinksManager = (projectId, projectName) => openDialog((close) => html`<${LinksManager} ...${{ projectId, projectName, close }} />`, { wide: true });

// ---------------- move to folder ----------------
function MovePicker({ projectId, projectName, current, excludeId, close }) {
  const [folders, setFolders] = useState(null);
  const [sel, setSel] = useState(current ?? null);
  useEffect(() => {
    api(`/api/projects/${projectId}/folders`).then((r) => setFolders(r.folders)).catch(toastError);
  }, []);
  const tree = [];
  const walk = (parentId, depth) => {
    for (const f of (folders || []).filter((x) => (x.parentId || null) === parentId)) {
      if (f.id === excludeId) continue;
      tree.push({ ...f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 1);
  return html`<div class="modal-body">
      <div class="folder-pick">
        <button class=${cls('fp-row', sel === null && 'on')} onClick=${() => setSel(null)}><${Icon} name="grid" size=${16} />${projectName} <span class="muted-text">(top level)</span></button>
        ${!folders && html`<div class="center-pad"><${Spinner} /></div>`}
        ${tree.map((f) => html`<button key=${f.id} class=${cls('fp-row', sel === f.id && 'on')} style=${`padding-left:${12 + f.depth * 18}px`} onClick=${() => setSel(f.id)}><${Icon} name="folder" size=${16} />${f.name}</button>`)}
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onClick=${() => close(undefined)}>Cancel</button><button class="btn btn-primary" disabled=${sel === (current ?? null)} onClick=${() => close({ folderId: sel })}>Move here</button></div>`;
}
export const pickFolder = (opts) => openDialog((close) => html`<${ModalHeader} title=${opts.title || 'Move to…'} close=${close} /><${MovePicker} ...${opts} close=${close} />`);

// ---------------- manage versions ----------------
function VersionManager({ asset, versions: initial, close }) {
  const [versions, setVersions] = useState(initial);
  const [busy, setBusy] = useState(false);
  const changed = { current: false };
  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const reorder = (i, dir) =>
    run(async () => {
      const ids = versions.map((v) => v.id);
      const j = i + dir;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      const r = await api(`/api/assets/${asset.id}/order`, { method: 'POST', body: { versionIds: ids } });
      setVersions(r.versions);
    });
  const unstack = (v) =>
    run(async () => {
      await api(`/api/versions/${v.id}/unstack`, { method: 'POST' });
      toast(`V${v.number} is now its own asset`, 'success');
      const r = await api(`/api/assets/${asset.id}`);
      setVersions(r.versions);
    });
  const remove = (v) =>
    run(async () => {
      const last = versions.length === 1;
      if (!(await confirmDialog({ title: `Delete V${v.number}?`, message: `“${v.fileName}” and its comments will be deleted. The file goes to your Google Drive trash.`, confirmLabel: 'Delete', danger: true }))) return;
      await api(`/api/versions/${v.id}`, { method: 'DELETE' });
      if (last) return close('deleted');
      const r = await api(`/api/assets/${asset.id}`);
      setVersions(r.versions);
    });
  const shown = [...versions].reverse();
  return html`<${ModalHeader} title="Version stack" close=${() => close(true)} />
    <div class="modal-body">
      <p class="muted-text small">The top version is what people see first. Drag a card onto another in the grid to add versions.</p>
      <div class="vm-list">
        ${shown.map((v) => {
          const i = versions.indexOf(v);
          return html`<div class="vm-row" key=${v.id}>
            <div class="vm-thumb">${v.thumb ? html`<img src=${v.thumb} alt="" />` : html`<${Icon} name="film" size=${20} />`}</div>
            <div class="vm-main">
              <div><b>V${v.number}</b> ${i === versions.length - 1 && html`<span class="badge">Current</span>`}</div>
              <div class="muted-text small" title=${v.fileName}>${v.fileName}</div>
              <div class="muted-text small">${fmtBytes(v.size)} · ${timeAgo(v.createdAt)} · ${v.commentCount} comments</div>
            </div>
            <div class="vm-actions">
              <button class="icon-btn sm" disabled=${busy || i === versions.length - 1} title="Move up" onClick=${() => reorder(i, 1)}><${Icon} name="up" size=${15} /></button>
              <button class="icon-btn sm" disabled=${busy || i === 0} title="Move down" onClick=${() => reorder(i, -1)}><${Icon} name="down" size=${15} /></button>
              <button class="icon-btn sm" disabled=${busy || versions.length < 2} title="Unstack (make it a separate asset)" onClick=${() => unstack(v)}><${Icon} name="unstack" size=${15} /></button>
              <button class="icon-btn sm danger" disabled=${busy} title="Delete version" onClick=${() => remove(v)}><${Icon} name="trash" size=${15} /></button>
            </div>
          </div>`;
        })}
      </div>
    </div>
    <div class="modal-foot"><button class="btn btn-primary" onClick=${() => close(true)}>Done</button></div>`;
}
export const openVersionManager = (asset, versions) => openDialog((close) => html`<${VersionManager} ...${{ asset, versions, close }} />`);

// ---------------- settings ----------------
function SettingsBody({ close, onSaved }) {
  const [s, setS] = useState(null);
  const [limit, setLimit] = useState('');
  const [name, setName] = useState('');
  const [autoOn, setAutoOn] = useState(true);
  const [autoDays, setAutoDays] = useState(90);
  useEffect(() => {
    api('/api/settings')
      .then((r) => {
        setS(r);
        setLimit(String(r.storageLimitGb));
        setName(r.ownerName);
        setAutoOn(r.autoDelete.enabled);
        setAutoDays(r.autoDelete.days);
      })
      .catch(toastError);
  }, []);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', { method: 'PATCH', body: { storageLimitGb: Number(limit), ownerName: name, autoDeleteEnabled: autoOn, autoDeleteDays: Number(autoDays) } });
      toast('Settings saved', 'success');
      onSaved?.();
      close(true);
    } catch (err) {
      toastError(err);
    }
  };
  if (!s) return html`<div class="modal-body center-pad"><${Spinner} /></div>`;
  const acct = s.account;
  const usedPct = s.storage.limit ? Math.min(100, (s.storage.used / s.storage.limit) * 100) : 0;
  return html`<form onSubmit=${save}>
    <div class="modal-body">
      <div class="settings-section">
        <h3>Storage</h3>
        <div class="meter big"><div style=${`width:${usedPct}%`} class=${usedPct > 90 ? 'hot' : ''}></div></div>
        <p class="muted-text small">${fmtBytes(s.storage.used)} used of your ${fmtBytes(s.storage.limit)} Cutroom allowance${s.storage.reserved ? ` (+${fmtBytes(s.storage.reserved)} uploading)` : ''}.</p>
        <label class="field"><span>Storage allowance (GB)</span><input type="number" min="1" step="1" value=${limit} onInput=${(e) => setLimit(e.target.value)} /></label>
        ${s.mode === 'drive'
          ? html`<div class="info-box">
              <${Icon} name="drive" size=${18} />
              <div>
                <div>Files are stored in <b>Google Drive</b>${acct?.email ? html` (${acct.email})` : ''}${s.driveFolderUrl ? html` in the <a href=${s.driveFolderUrl} target="_blank" rel="noopener">Cutroom folder</a>` : ''}.</div>
                ${acct && html`<div class="muted-text small">Your Google account: ${fmtBytes(acct.usage)} used${acct.limit ? ` of ${fmtBytes(acct.limit)}` : ' (unlimited)'}${acct.limit && acct.limit - acct.usage < s.storage.limit - s.storage.used ? html`. <b class="warn-text">Your Google plan has less free space than your Cutroom allowance.</b>` : ''}</div>`}
                ${s.accountError && html`<div class="warn-text small">${s.accountError}</div>`}
                <a class="btn btn-sm" href="/auth/google?reconnect=1" data-native>Reconnect Google Drive</a>
              </div>
            </div>`
          : html`<div class="info-box"><${Icon} name="alert" size=${18} /><div>Files are stored on this server's disk (local mode). Set up Google Drive in <code>.env</code> to store them in Drive. See README.</div></div>`}
      </div>
      <div class="settings-section">
        <h3>Unused projects</h3>
        <${Toggle} checked=${autoOn} onChange=${setAutoOn} label="Delete projects nobody has used in a while"
          hint="Uploads, comments, approvals and clients opening review links all count as use." />
        ${autoOn && html`<label class="field"><span>Delete after</span>
          <select value=${autoDays} onChange=${(e) => setAutoDays(Number(e.target.value))}>
            ${s.autoDelete.choices.map((d) => html`<option value=${d}>${d} days without use</option>`)}
          </select></label>`}
        <p class="muted-text small">Nothing is deleted without warning: Cutroom shows a reminder at least ${s.autoDelete.noticeDays} days before, with buttons to keep the project. Deleted projects can be restored from <b>Recently deleted</b> for ${s.autoDelete.restoreDays} days. To protect one project for good, choose <b>Never auto-delete</b> in its menu.</p>
      </div>
      <div class="settings-section">
        <h3>Your name on comments</h3>
        <label class="field"><input value=${name} maxlength="80" onInput=${(e) => setName(e.target.value)} /></label>
      </div>
      <div class="settings-section">
        <h3>Keyboard shortcuts in the player</h3>
        <div class="shortcuts">
          <span><kbd>Space</kbd> / <kbd>K</kbd> play/pause</span><span><kbd>←</kbd> <kbd>→</kbd> step one frame</span>
          <span><kbd>Shift</kbd>+<kbd>←</kbd> <kbd>→</kbd> jump 1 second</span><span><kbd>J</kbd> back 5s · <kbd>L</kbd> faster</span>
          <span><kbd>C</kbd> write a comment</span><span><kbd>F</kbd> fullscreen · <kbd>M</kbd> mute</span>
        </div>
      </div>
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${() => close(false)}>Cancel</button><button class="btn btn-primary">Save</button></div>
  </form>`;
}
export const openSettings = (onSaved) => openDialog((close) => html`<${ModalHeader} title="Settings" close=${close} /><${SettingsBody} close=${close} onSaved=${onSaved} />`);
