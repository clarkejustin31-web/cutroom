// The owner's notifications: what reviewers did, for the bell in the app and, when the
// owner turns it on, email alerts sent through Resend (resend.com).
import { q, getSetting, setSetting } from './db.js';
import { config } from './config.js';
import { httpError, newId } from './util.js';
import { reviewerAvatarUrl } from './avatars.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

export const KINDS = ['comment', 'reply', 'approved', 'changes', 'view'];
const DEFAULTS = {
  bell: { comment: true, reply: true, approved: true, changes: true, view: true },
  email: { comment: true, reply: true, approved: true, changes: true, view: false },
  emailOn: false,
  emailTo: '', // empty: the address the owner signs in with
  emailMode: 'batch', // batch: a few minutes after something happens; hourly; daily
};
const MODES = ['batch', 'hourly', 'daily'];

export function notifyPrefs() {
  let saved = {};
  try {
    saved = JSON.parse(getSetting('notify_prefs') || '{}');
  } catch {}
  return {
    ...DEFAULTS,
    ...saved,
    bell: { ...DEFAULTS.bell, ...saved.bell },
    email: { ...DEFAULTS.email, ...saved.email },
  };
}

export function setNotifyPrefs(b) {
  const p = notifyPrefs();
  for (const group of ['bell', 'email']) {
    if (b[group] && typeof b[group] === 'object') for (const k of KINDS) if (typeof b[group][k] === 'boolean') p[group][k] = b[group][k];
  }
  if (typeof b.emailOn === 'boolean') p.emailOn = b.emailOn;
  if (b.emailMode !== undefined) {
    if (!MODES.includes(b.emailMode)) throw httpError(400, 'Unknown email frequency');
    p.emailMode = b.emailMode;
  }
  if (b.emailTo !== undefined) {
    const to = String(b.emailTo || '').trim().slice(0, 200);
    if (to && !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(to)) throw httpError(400, "That email address doesn't look right");
    p.emailTo = to;
  }
  setSetting('notify_prefs', JSON.stringify(p));
  return p;
}

const emailTo = (p = notifyPrefs()) => p.emailTo || getSetting('owner_email') || config.ownerEmail;
export const emailStatus = () => ({
  configured: !!config.resendApiKey,
  to: emailTo(),
  from: config.mailFrom,
  lastSentAt: Number(getSetting('notify_last_email_at')) || null,
  lastError: getSetting('notify_email_error') || null,
});

/** Record something a reviewer did. Never throws: a notification must not break a comment. */
export function notify(ev) {
  try {
    const p = notifyPrefs();
    const t = Date.now();
    const forEmail = p.emailOn && p.email[ev.kind] && !!config.resendApiKey;
    q.run(
      `INSERT INTO notifications(id, kind, actor, actor_key, project_id, asset_id, version_id, comment_id, share_id, body, created_at, emailed_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId(), ev.kind, ev.actor || null, ev.actorKey || null, ev.projectId || null, ev.assetId || null, ev.versionId || null,
      ev.commentId || null, ev.shareId || null, ev.body ? String(ev.body).slice(0, 500) : null, t, forEmail ? null : 0
    );
    q.run('DELETE FROM notifications WHERE created_at < ?', t - 90 * DAY);
  } catch (e) {
    console.error('[notify]', e.message);
  }
}

/** A reviewer opened a link. Counted once per person per link every 12 hours. */
export function notifyView(share, actorKey, actorName) {
  const recent = q.get(
    "SELECT 1 FROM notifications WHERE kind = 'view' AND share_id = ? AND actor_key IS ? AND created_at > ?",
    share.id, actorKey || null, Date.now() - 12 * 60 * MIN
  );
  if (recent) return;
  const known = actorKey && q.get('SELECT author_name FROM comments WHERE author_key = ? ORDER BY created_at DESC LIMIT 1', actorKey);
  notify({
    kind: 'view',
    actor: actorName || known?.author_name || null,
    actorKey,
    projectId: share.project_id,
    assetId: share.scope === 'asset' ? share.target_id : null,
    shareId: share.id,
  });
}

const VERBS = { comment: 'commented on', reply: 'replied on', approved: 'approved', changes: 'requested changes on', view: 'opened' };

function rows(where, params, limit) {
  return q.all(
    `SELECT n.*, a.name AS asset_name, p.name AS project_name, s.name AS share_name, s.scope AS share_scope,
            v.position AS version_number,
            rp.id AS avatar_id, rp.updated_at AS avatar_at
       FROM notifications n
       LEFT JOIN assets a ON a.id = n.asset_id
       LEFT JOIN projects p ON p.id = n.project_id
       LEFT JOIN shares s ON s.id = n.share_id
       LEFT JOIN versions v ON v.id = n.version_id
       LEFT JOIN reviewer_profiles rp ON rp.key_hash = n.actor_key AND rp.avatar IS NOT NULL
      WHERE ${where}
      ORDER BY n.created_at DESC
      LIMIT ${Number(limit) || 50}`,
    ...params
  );
}

function out(n) {
  const target =
    n.kind === 'view'
      ? n.asset_name || (n.share_name ? `“${n.share_name}”` : 'your review link')
      : n.asset_name || 'a deleted file';
  let href = null;
  if (n.asset_name) href = `/a/${n.asset_id}${n.version_id ? `?v=${n.version_id}` : ''}`;
  else if (n.project_name) href = `/p/${n.project_id}`;
  return {
    id: n.id,
    kind: n.kind,
    actor: n.actor || (n.kind === 'view' ? 'Someone' : 'A reviewer'),
    actorAvatar: reviewerAvatarUrl(n.avatar_id, n.avatar_at),
    verb: VERBS[n.kind] || n.kind,
    target,
    version: n.asset_name && n.version_number ? n.version_number : null,
    projectName: n.project_name || null,
    body: n.body,
    href,
    createdAt: n.created_at,
    read: !!n.read_at,
  };
}

export function listNotifications({ limit = 50 } = {}) {
  const bell = notifyPrefs().bell;
  const kinds = KINDS.filter((k) => bell[k]);
  if (!kinds.length) return { items: [], unread: 0 };
  const inKinds = `n.kind IN (${kinds.map(() => '?').join(',')})`;
  const items = rows(inKinds, kinds, Math.min(100, limit)).map(out);
  const unread = q.get(`SELECT COUNT(*) AS n FROM notifications n WHERE ${inKinds} AND n.read_at IS NULL`, ...kinds).n;
  return { items, unread };
}

export function unreadCount() {
  const bell = notifyPrefs().bell;
  const kinds = KINDS.filter((k) => bell[k]);
  if (!kinds.length) return 0;
  return q.get(`SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL AND kind IN (${kinds.map(() => '?').join(',')})`, ...kinds).n;
}

export function markRead({ ids, all }) {
  const t = Date.now();
  if (all) return q.run('UPDATE notifications SET read_at = ? WHERE read_at IS NULL', t);
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 200)) q.run('UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL', t, String(id));
}

// ---------- email ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function sendEmail({ to, subject, text, html }) {
  if (!config.resendApiKey) throw httpError(400, 'Email is not set up on this server (RESEND_API_KEY is missing)');
  const res = await fetch(`${config.resendApiUrl}/emails`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.resendApiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: config.mailFrom, to: [to], subject: oneLine(subject).slice(0, 180), text, html }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw httpError(502, `The email service refused the message: ${oneLine(data.message || res.statusText).slice(0, 200)}`);
  }
}

function layoutEmail(title, inner, footer) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d1d24">
<div style="max-width:560px;margin:0 auto;padding:28px 16px">
<div style="font-weight:700;font-size:17px;margin-bottom:14px;color:#6c5cff">Cutroom</div>
<div style="background:#fff;border:1px solid #e4e4ec;border-radius:12px;padding:20px 22px">
<h1 style="font-size:18px;margin:0 0 14px">${esc(title)}</h1>${inner}</div>
<p style="font-size:12px;color:#7a7a8c;margin:16px 4px">${footer}</p></div></body></html>`;
}

function digest(list) {
  const items = list.map(out);
  const shown = items.slice(0, 40);
  const line = (n) => `${n.actor} ${n.verb} ${n.target}${n.version ? ` (V${n.version})` : ''}`;
  const subject = items.length === 1 ? line(items[0]) : `${items.length} new updates on Cutroom`;
  const link = (n) => `${config.publicUrl}${n.href || '/'}`;
  const text =
    shown.map((n) => `• ${line(n)}${n.projectName ? ` in ${n.projectName}` : ''}${n.body ? `\n  “${oneLine(n.body).slice(0, 300)}”` : ''}\n  ${link(n)}`).join('\n\n') +
    (items.length > shown.length ? `\n\n…and ${items.length - shown.length} more.` : '') +
    `\n\nYou get these emails because email alerts are on in Cutroom: Settings → Notifications.`;
  const html = layoutEmail(
    items.length === 1 ? 'New activity on your review' : `${items.length} new updates`,
    shown
      .map(
        (n) => `<div style="padding:12px 0;border-top:1px solid #eeeef3">
<div style="font-size:14px"><b>${esc(n.actor)}</b> ${esc(n.verb)} <b>${esc(n.target)}</b>${n.version ? ` <span style="color:#7a7a8c">V${n.version}</span>` : ''}</div>
${n.projectName ? `<div style="font-size:12px;color:#7a7a8c;margin-top:2px">${esc(n.projectName)}</div>` : ''}
${n.body ? `<div style="font-size:14px;margin-top:8px;padding:8px 12px;background:#f6f6fa;border-radius:8px">${esc(oneLine(n.body).slice(0, 300))}</div>` : ''}
<a href="${esc(link(n))}" style="display:inline-block;margin-top:8px;font-size:13px;color:#6c5cff">Open in Cutroom</a></div>`
      )
      .join('') + (items.length > shown.length ? `<p style="font-size:13px;color:#7a7a8c">…and ${items.length - shown.length} more.</p>` : ''),
    'You get these emails because email alerts are on in Cutroom: Settings → Notifications.'
  );
  return { subject, text, html };
}

let sending = false;
let failures = 0;
let nextTry = 0;

/** Send the waiting alerts when they are due. Runs every minute. */
export async function processEmailQueue() {
  if (sending || !config.resendApiKey) return;
  const p = notifyPrefs();
  const now = Date.now();
  if (!p.emailOn || now < nextTry) return;
  const pending = rows('n.emailed_at IS NULL AND n.created_at > ?', [now - 3 * DAY], 200).reverse();
  if (!pending.length) return;
  const last = Number(getSetting('notify_last_email_at')) || 0;
  // "batch" waits two minutes after the first event so a burst of comments arrives as one email.
  const due =
    p.emailMode === 'hourly' ? now - last >= 60 * MIN : p.emailMode === 'daily' ? now - last >= DAY : now - pending[0].created_at >= 2 * MIN;
  if (!due) return;
  sending = true;
  const mark = (v) => pending.forEach((n) => q.run('UPDATE notifications SET emailed_at = ? WHERE id = ?', v, n.id));
  try {
    await sendEmail({ to: emailTo(p), ...digest(pending) });
    mark(now);
    setSetting('notify_last_email_at', now);
    setSetting('notify_email_error', null);
    failures = 0;
  } catch (e) {
    failures++;
    nextTry = now + Math.min(60, 2 ** failures) * MIN;
    setSetting('notify_email_error', oneLine(e.message).slice(0, 300));
    console.error('[email] alert not sent:', e.message);
    if (failures >= 6) {
      mark(-1); // give up on this batch rather than retrying forever
      failures = 0;
    }
  } finally {
    sending = false;
  }
}

export async function sendTestEmail() {
  const to = emailTo();
  if (!to) throw httpError(400, 'Add an email address first');
  await sendEmail({
    to,
    subject: 'Cutroom test email',
    text: 'Email alerts from Cutroom are working. You will get an email when reviewers comment, approve or request changes.',
    html: layoutEmail(
      'Email alerts are working',
      '<p style="font-size:14px;margin:0">You will get an email when reviewers comment, approve or request changes, as set in Settings → Notifications.</p>',
      'Sent because you pressed “Send a test email” in Cutroom.'
    ),
  });
  setSetting('notify_email_error', null);
  return to;
}

export function startEmailQueue() {
  setInterval(() => processEmailQueue().catch((e) => console.error('[email]', e.message)), MIN).unref();
}
