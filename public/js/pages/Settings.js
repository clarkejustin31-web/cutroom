// Settings: profile, appearance & layout, notifications, storage.
import { useEffect, useState } from 'preact/hooks';
import {
  html, api, toast, toastError, fmtBytes, timeAgo, cls, useStore, navigate,
  prefs, setPrefs, me, squareImage, pickImage, ACCENTS, DASH_SECTIONS, DEFAULT_PREFS,
} from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Spinner, Toggle, confirmDialog } from '../components/ui.js';

const TABS = [
  ['profile', 'Profile', 'user'],
  ['appearance', 'Appearance & layout', 'palette'],
  ['notifications', 'Notifications', 'bell'],
  ['storage', 'Storage', 'drive'],
];

export function SettingsPage({ tab, session, onChanged }) {
  const active = TABS.some((t) => t[0] === tab) ? tab : 'profile';
  return html`<div class="project">
    <div class="topbar"><div class="dash-title"><h1>Settings</h1></div></div>
    <div class="content settings-page">
      <nav class="settings-tabs" aria-label="Settings">
        ${TABS.map(([k, label, icon]) => html`<a href=${`/settings/${k}`} class=${cls('settings-tab', active === k && 'active')} aria-current=${active === k ? 'page' : undefined}>
          <${Icon} name=${icon} size=${16} />${label}</a>`)}
      </nav>
      <div class="settings-body">
        ${active === 'profile' && html`<${ProfileTab} session=${session} />`}
        ${active === 'appearance' && html`<${AppearanceTab} />`}
        ${active === 'notifications' && html`<${NotificationsTab} />`}
        ${active === 'storage' && html`<${StorageTab} onChanged=${onChanged} />`}
      </div>
    </div>
  </div>`;
}

const Card = ({ title, hint, children, actions }) => html`<section class="set-card">
  <div class="set-card-head"><div><h2>${title}</h2>${hint && html`<p>${hint}</p>`}</div>${actions}</div>
  ${children}
</section>`;

// ---------------- profile ----------------
function ProfileTab({ session }) {
  const [p, setP] = useState(null);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const take = (r) => {
    setP(r);
    me.set({ name: r.name, avatar: r.avatar, title: r.title });
    return r;
  };
  useEffect(() => {
    api('/api/profile')
      .then((r) => {
        take(r);
        setName(r.name);
        setTitle(r.title);
      })
      .catch(toastError);
  }, []);
  if (!p) return html`<div class="center-pad"><${Spinner} /></div>`;

  const photo = async (fn, ok) => {
    setBusy(true);
    try {
      take(await fn());
      if (ok) toast(ok, 'success');
    } catch (e) {
      if (e) toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const upload = () =>
    photo(async () => {
      const file = await pickImage();
      if (!file) throw null;
      return api('/api/profile/avatar', { method: 'PUT', body: { image: await squareImage(file) } });
    }, 'Photo updated');
  const save = async (e) => {
    e.preventDefault();
    try {
      const r = take(await api('/api/profile', { method: 'PATCH', body: { name, title } }));
      setName(r.name);
      setTitle(r.title);
      toast('Profile saved', 'success');
    } catch (err) {
      toastError(err);
    }
  };
  const dirty = name !== p.name || title !== p.title;

  return html`<${Card} title="Your profile" hint="Reviewers see your name and photo next to your comments and replies.">
    <div class="profile-photo">
      <${Avatar} name=${p.name} src=${p.avatar} size=${84} />
      <div class="profile-photo-actions">
        <button class="btn btn-sm" onClick=${upload} disabled=${busy}><${Icon} name="upload" size=${15} />${p.avatar ? 'Change photo' : 'Upload photo'}</button>
        ${p.hasGooglePhoto && session.mode === 'drive' &&
        html`<button class="btn btn-sm btn-quiet" disabled=${busy} onClick=${() => photo(() => api('/api/profile/avatar/google', { method: 'POST' }), 'Using your Google photo')}>Use my Google photo</button>`}
        ${p.avatar && html`<button class="btn btn-sm btn-ghost-danger" disabled=${busy} onClick=${() => photo(() => api('/api/profile/avatar', { method: 'DELETE' }), 'Photo removed')}>Remove</button>`}
        <p class="muted-text small">JPEG, PNG or WebP. It's cropped to a square and made small before it's saved.</p>
      </div>
    </div>
    <form onSubmit=${save}>
      <div class="set-grid">
        <label class="field"><span>Name</span><input value=${name} maxlength="80" required onInput=${(e) => setName(e.target.value)} /></label>
        <label class="field"><span>Role <em>(optional)</em></span><input value=${title} maxlength="80" placeholder="e.g. Editor, Lumen Studio" onInput=${(e) => setTitle(e.target.value)} /></label>
      </div>
      ${p.email && html`<p class="muted-text small">Signed in as ${p.email}. Only you can see this.</p>`}
      <div class="set-actions"><button class="btn btn-primary" disabled=${!dirty || !name.trim()}>Save profile</button></div>
    </form>
  </${Card}>`;
}

// ---------------- appearance & layout ----------------
function Segmented({ value, options, onChange, label }) {
  return html`<div class="segmented" role="radiogroup" aria-label=${label}>
    ${options.map(([k, l, icon]) => html`<button type="button" role="radio" aria-checked=${value === k} class=${cls(value === k && 'on')} onClick=${() => onChange(k)}>
      ${icon && html`<${Icon} name=${icon} size=${15} />`}${l}</button>`)}
  </div>`;
}

export function DashboardLayoutEditor() {
  const p = useStore(prefs);
  const { order, hidden } = p.dashboard;
  const set = (dashboard) => setPrefs((cur) => ({ ...cur, dashboard: { ...cur.dashboard, ...dashboard } }));
  const move = (i, d) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set({ order: next });
  };
  return html`<ul class="layout-list">
    ${order.map((k, i) => {
      const shown = !hidden.includes(k);
      return html`<li key=${k} class=${cls(!shown && 'off')}>
        <input type="checkbox" class="switch" checked=${shown} aria-label=${`Show ${DASH_SECTIONS[k].label}`}
          onChange=${(e) => set({ hidden: e.target.checked ? hidden.filter((x) => x !== k) : [...hidden, k] })} />
        <span class="layout-name">${DASH_SECTIONS[k].label}</span>
        <span class="layout-w">${DASH_SECTIONS[k].width === 'half' ? 'Half width' : 'Full width'}</span>
        <button class="icon-btn sm" disabled=${i === 0} onClick=${() => move(i, -1)} aria-label=${`Move ${DASH_SECTIONS[k].label} up`}><${Icon} name="up" size=${15} /></button>
        <button class="icon-btn sm" disabled=${i === order.length - 1} onClick=${() => move(i, 1)} aria-label=${`Move ${DASH_SECTIONS[k].label} down`}><${Icon} name="down" size=${15} /></button>
      </li>`;
    })}
  </ul>
  <p class="muted-text small">Two half-width sections next to each other share a row.</p>`;
}

function AppearanceTab() {
  const p = useStore(prefs);
  const upd = (group, v) => setPrefs((cur) => ({ ...cur, [group]: { ...cur[group], ...v } }));
  return html`
    <${Card} title="Theme" hint="Changes apply straight away and follow you to other browsers where you sign in.">
      <div class="set-row"><span>Mode</span>
        <${Segmented} label="Theme" value=${p.theme} onChange=${(theme) => setPrefs({ theme })}
          options=${[['dark', 'Dark', 'moon'], ['light', 'Light', 'sun'], ['system', 'Match system']]} />
      </div>
      <div class="set-row"><span>Accent colour</span>
        <div class="accents">
          ${ACCENTS.map((c) => html`<button type="button" class=${cls('accent-dot', p.accent === c && 'on')} style=${`background:${c}`} aria-label=${`Accent ${c}`} onClick=${() => setPrefs({ accent: c })}></button>`)}
          <label class=${cls('accent-dot accent-custom', !ACCENTS.includes(p.accent) && 'on')} title="Pick any colour" style=${!ACCENTS.includes(p.accent) ? `background:${p.accent}` : ''}>
            <input type="color" value=${p.accent} aria-label="Custom accent colour" onInput=${(e) => setPrefs({ accent: e.target.value })} />
            ${ACCENTS.includes(p.accent) && html`<${Icon} name="plus" size=${14} />`}
          </label>
        </div>
      </div>
    </${Card}>

    <${Card} title="Home dashboard" hint="Choose which sections appear on your home page, and in what order.">
      <${DashboardLayoutEditor} />
    </${Card}>

    <${Card} title="Sidebar">
      <div class="set-row"><span>Sidebar</span>
        <${Segmented} label="Sidebar" value=${p.sidebar.collapsed ? 'icons' : 'full'} onChange=${(v) => upd('sidebar', { collapsed: v === 'icons' })}
          options=${[['full', 'Full'], ['icons', 'Icons only']]} />
      </div>
      <div class="set-row"><span>Order projects by</span>
        <${Segmented} label="Project order" value=${p.sidebar.sort} onChange=${(sort) => upd('sidebar', { sort })}
          options=${[['name', 'Name'], ['recent', 'Recent activity'], ['created', 'Newest']]} />
      </div>
      <div class="set-row"><span>Pinned projects<small>Right-click a project in the sidebar to pin it to the top.</small></span>
        <button class="btn btn-sm" disabled=${!p.sidebar.pinned.length} onClick=${() => upd('sidebar', { pinned: [] })}>Unpin all (${p.sidebar.pinned.length})</button>
      </div>
    </${Card}>

    <${Card} title="Files in a project">
      <div class="set-row"><span>Show files as</span>
        <${Segmented} label="File view" value=${p.files.view} onChange=${(view) => upd('files', { view })}
          options=${[['grid', 'Grid', 'grid'], ['list', 'List', 'list']]} />
      </div>
      <div class="set-row"><span>Card size</span>
        <${Segmented} label="Card size" value=${p.files.size} onChange=${(size) => upd('files', { size })}
          options=${[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]} />
      </div>
    </${Card}>

    <div class="set-actions"><button class="btn btn-quiet" onClick=${async () => {
      if (await confirmDialog({ title: 'Reset appearance and layout?', message: 'Theme, colour, dashboard, sidebar and file view go back to how they were at the start.', confirmLabel: 'Reset' }))
        setPrefs(DEFAULT_PREFS);
    }}>Reset to default</button></div>
  `;
}

// ---------------- notifications ----------------
const KIND_LABELS = [
  ['comment', 'New comments', 'A reviewer leaves a comment'],
  ['reply', 'Replies', 'A reviewer replies in a comment thread'],
  ['approved', 'Approvals', 'A reviewer approves a version'],
  ['changes', 'Change requests', 'A reviewer asks for changes'],
  ['view', 'Link opened', 'Someone opens one of your review links (once every 12 hours per person)'],
];

function NotificationsTab() {
  const [d, setD] = useState(null);
  const [to, setTo] = useState('');
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    api('/api/notifications/settings')
      .then((r) => {
        setD(r);
        setTo(r.prefs.emailTo);
      })
      .catch(toastError);
  }, []);
  if (!d) return html`<div class="center-pad"><${Spinner} /></div>`;
  const { prefs: np, email } = d;
  const save = async (patch, ok) => {
    try {
      setD(await api('/api/notifications/settings', { method: 'PATCH', body: patch }));
      if (ok) toast(ok, 'success');
    } catch (e) {
      toastError(e);
    }
  };
  const flip = (group, k, v) => save({ [group]: { [k]: v } });
  const test = async () => {
    setTesting(true);
    try {
      const r = await api('/api/notifications/test-email', { method: 'POST' });
      toast(`Test email sent to ${r.to}. Check your inbox (and spam folder).`, 'success', 8000);
      setD(await api('/api/notifications/settings'));
    } catch (e) {
      toastError(e);
    } finally {
      setTesting(false);
    }
  };
  const emailReady = email.configured;

  return html`
    <${Card} title="What to tell you about" hint="The bell shows these in Cutroom. Email alerts are optional.">
      <div class="notif-matrix" role="table">
        <div class="nm-row nm-head" role="row"><span role="columnheader">Event</span><span role="columnheader">Bell</span><span role="columnheader">Email</span></div>
        ${KIND_LABELS.map(([k, label, hint]) => html`<div class="nm-row" role="row">
          <span role="cell"><b>${label}</b><small>${hint}</small></span>
          <span role="cell"><input type="checkbox" class="switch" checked=${np.bell[k]} aria-label=${`${label} in the bell`} onChange=${(e) => flip('bell', k, e.target.checked)} /></span>
          <span role="cell"><input type="checkbox" class="switch" checked=${np.email[k]} disabled=${!np.emailOn} aria-label=${`${label} by email`} onChange=${(e) => flip('email', k, e.target.checked)} /></span>
        </div>`)}
      </div>
    </${Card}>

    <${Card} title="Email alerts" hint="Get an email when reviewers act, bundled so a burst of comments arrives as one message.">
      ${!emailReady &&
      html`<div class="info-box"><${Icon} name="alert" size=${18} /><div>
        <div><b>Email isn't set up on this server yet.</b> Cutroom sends alerts through Resend, which has a free plan (100 emails a day).</div>
        <div class="muted-text small">Create a Resend account, make an API key, and add it on Render as <code>RESEND_API_KEY</code>. Until you verify your own domain in Resend, it can only send to the address you signed up to Resend with.</div>
      </div></div>`}
      <${Toggle} label="Send me email alerts" hint=${emailReady ? 'Turn off any time.' : 'Available once email is set up.'} checked=${np.emailOn && emailReady}
        onChange=${(v) => (emailReady ? save({ emailOn: v }, v ? 'Email alerts on' : 'Email alerts off') : toast('Set up email on the server first', 'error'))} />
      <div class=${cls('set-grid', !np.emailOn && 'dim')}>
        <label class="field"><span>Send to</span>
          <input type="email" value=${to} placeholder=${email.to || 'you@example.com'} disabled=${!np.emailOn} maxlength="200"
            onInput=${(e) => setTo(e.target.value)} onBlur=${() => to !== np.emailTo && save({ emailTo: to }, 'Email address saved')} />
        </label>
        <label class="field"><span>How often</span>
          <select value=${np.emailMode} disabled=${!np.emailOn} onChange=${(e) => save({ emailMode: e.target.value })}>
            <option value="batch">Within a few minutes</option>
            <option value="hourly">At most once an hour</option>
            <option value="daily">Once a day</option>
          </select>
        </label>
      </div>
      <div class="set-actions">
        <button class="btn btn-sm" disabled=${!emailReady || testing} onClick=${test}>${testing ? 'Sending…' : 'Send a test email'}</button>
        ${email.lastSentAt && html`<span class="muted-text small">Last alert sent ${timeAgo(email.lastSentAt)}</span>`}
      </div>
      ${email.lastError && html`<div class="err-box">Last email failed: ${email.lastError}</div>`}
      ${emailReady && html`<p class="muted-text small">Sent from ${email.from}. If you leave “Send to” empty, alerts go to ${email.to || 'the address you sign in with'}.</p>`}
      <p class="muted-text small">On Render's free plan the server sleeps when nobody uses it, so hourly and daily emails go out when it next wakes.</p>
    </${Card}>
  `;
}

// ---------------- storage ----------------
function StorageTab({ onChanged }) {
  const [s, setS] = useState(null);
  const [limit, setLimit] = useState('');
  useEffect(() => {
    api('/api/settings')
      .then((r) => {
        setS(r);
        setLimit(String(r.storageLimitGb));
      })
      .catch(toastError);
  }, []);
  if (!s) return html`<div class="center-pad"><${Spinner} /></div>`;
  const acct = s.account;
  const usedPct = s.storage.limit ? Math.min(100, (s.storage.used / s.storage.limit) * 100) : 0;
  const save = async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', { method: 'PATCH', body: { storageLimitGb: Number(limit) } });
      toast('Storage allowance saved', 'success');
      onChanged?.();
    } catch (err) {
      toastError(err);
    }
  };
  return html`
    <${Card} title="Storage">
      <div class="meter big"><div style=${`width:${usedPct}%`} class=${usedPct > 90 ? 'hot' : ''}></div></div>
      <p class="muted-text small">${fmtBytes(s.storage.used)} used of your ${fmtBytes(s.storage.limit)} Cutroom allowance${s.storage.reserved ? ` (+${fmtBytes(s.storage.reserved)} uploading)` : ''}.</p>
      <form onSubmit=${save} class="set-inline">
        <label class="field"><span>Storage allowance (GB)</span><input type="number" min="1" step="1" value=${limit} onInput=${(e) => setLimit(e.target.value)} /></label>
        <button class="btn" disabled=${String(s.storageLimitGb) === limit}>Save</button>
      </form>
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
    </${Card}>
    <${UnusedProjectsCard} s=${s} setS=${setS} onChanged=${onChanged} />
    <${Card} title="Keyboard shortcuts in the player">
      <div class="shortcuts">
        <span><kbd>Space</kbd> / <kbd>K</kbd> play/pause</span><span><kbd>←</kbd> <kbd>→</kbd> step one frame</span>
        <span><kbd>Shift</kbd>+<kbd>←</kbd> <kbd>→</kbd> jump 1 second</span><span><kbd>J</kbd> back 5s · <kbd>L</kbd> faster</span>
        <span><kbd>C</kbd> write a comment</span><span><kbd>F</kbd> fullscreen · <kbd>M</kbd> mute</span>
        <span><kbd>A</kbd> comment on a spot or area of the frame</span>
      </div>
    </${Card}>
  `;
}

// Auto-delete of projects nobody has used for a while (see server/lifecycle.js).
function UnusedProjectsCard({ s, setS, onChanged }) {
  const a = s.autoDelete;
  const save = async (patch) => {
    try {
      await api('/api/settings', { method: 'PATCH', body: patch });
      setS((x) => ({ ...x, autoDelete: { ...x.autoDelete, ...(patch.autoDeleteEnabled !== undefined && { enabled: patch.autoDeleteEnabled }), ...(patch.autoDeleteDays !== undefined && { days: patch.autoDeleteDays }) } }));
      toast('Saved', 'success', 1500);
      onChanged?.();
    } catch (err) {
      toastError(err);
    }
  };
  return html`<${Card} title="Unused projects" hint="Free up space from finished projects you've stopped using, without losing anything by surprise.">
    <${Toggle} checked=${a.enabled} onChange=${(v) => save({ autoDeleteEnabled: v })} label="Delete projects nobody has used in a while"
      hint="Uploads, comments, approvals and clients opening review links all count as use." />
    ${a.enabled &&
    html`<label class="field unused-days"><span>Delete after</span>
      <select value=${a.days} onChange=${(e) => save({ autoDeleteDays: Number(e.target.value) })}>
        ${a.choices.map((d) => html`<option value=${d}>${d} days without use</option>`)}
      </select></label>`}
    <p class="muted-text small unused-note">Nothing is deleted without warning: Cutroom shows a reminder at least ${a.noticeDays} days before, with buttons to keep the project. Deleted projects can be restored from <a href="/trash">Recently deleted</a> for ${a.restoreDays} days. To protect one project for good, choose <b>Never auto-delete</b> in its menu.</p>
  </${Card}>`;
}

export const goSettings = (tab = 'profile') => navigate(`/settings/${tab}`);
