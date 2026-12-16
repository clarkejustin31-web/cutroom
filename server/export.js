// Export comments as CSV, plain text, or an EDL of markers that DaVinci Resolve can import.
import { q, getSetting } from './db.js';
import { baseName } from './util.js';

function tc(seconds, fps, offsetFrames = 0) {
  const base = Math.round(fps || 24);
  let frames = Math.floor((seconds || 0) * (fps || 24) + 1e-6) + offsetFrames;
  const ff = frames % base;
  frames = Math.floor(frames / base);
  const ss = frames % 60;
  const mm = Math.floor(frames / 60) % 60;
  const hh = Math.floor(frames / 3600);
  return [hh, mm, ss, ff].map((n) => String(n).padStart(2, '0')).join(':');
}
function parseTc(str, fps) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})[:;](\d{2})$/.exec(str || '');
  if (!m) return 0;
  const base = Math.round(fps || 24);
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * base + Number(m[4]);
}
const pct = (n) => `${Math.round(n * 100)}%`;
// Where on the frame a comment points, for people reading an export.
function areaText(json) {
  if (!json) return '';
  const a = JSON.parse(json);
  return a.w && a.h
    ? `Box ${pct(a.w)} × ${pct(a.h)} at ${pct(a.x)} from left, ${pct(a.y)} from top`
    : `Pin at ${pct(a.x)} from left, ${pct(a.y)} from top`;
}
// A leading = + - @ (or tab/return) makes spreadsheet apps run the cell as a formula,
// so a reviewer's comment could become a live formula. Prefix those with an apostrophe.
const csvCell = (s) => {
  let v = String(s ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
};

export function exportComments(version, asset, format, start) {
  const fps = version.fps || 24;
  const rows = q.all("SELECT * FROM comments WHERE version_id = ? AND kind = 'comment' ORDER BY COALESCE(time_in, 1e12), created_at", version.id);
  const top = rows.filter((c) => !c.parent_id);
  const replies = (id) => rows.filter((c) => c.parent_id === id);
  const name = `${baseName(asset.name)} v${version.position}`;

  if (format === 'edl') {
    const offset = parseTc(start, fps);
    const lines = [`TITLE: ${name.replace(/[\r\n]/g, ' ')}`, 'FCM: NON-DROP FRAME', ''];
    let n = 0;
    for (const c of top) {
      if (c.time_in === null) continue;
      n++;
      const a = tc(c.time_in, fps, offset);
      const b = tc(c.time_in, fps, offset + 1);
      const durFrames = c.time_out ? Math.max(1, Math.round((c.time_out - c.time_in) * fps)) : 1;
      const text = `${c.author_name}: ${c.body}`.replace(/[\r\n|]+/g, ' ').slice(0, 250);
      const color = c.completed ? 'ResolveColorGreen' : c.is_owner ? 'ResolveColorBlue' : 'ResolveColorRed';
      lines.push(`${String(n).padStart(3, '0')}  001      V     C        ${a} ${b} ${a} ${b}  `);
      lines.push(` |C:${color} |M:${text} |D:${durFrames}`);
      lines.push('');
    }
    return { filename: `${name} markers.edl`, type: 'text/plain; charset=utf-8', body: lines.join('\r\n') };
  }

  if (format === 'txt') {
    const out = [`${name}: comments`, ''];
    top.forEach((c, i) => {
      const when = c.time_in !== null ? `[${tc(c.time_in, fps)}${c.time_out ? ` - ${tc(c.time_out, fps)}` : ''}] ` : '';
      out.push(`${i + 1}. ${when}${c.author_name}${c.completed ? ' (done)' : ''}: ${c.body}`);
      if (c.area) out.push(`     ${areaText(c.area)}`);
      for (const r of replies(c.id)) out.push(`     ↳ ${r.author_name}: ${r.body}`);
    });
    return { filename: `${name} comments.txt`, type: 'text/plain; charset=utf-8', body: out.join('\n') };
  }

  const header = ['#', 'Timecode In', 'Timecode Out', 'Author', 'Comment', 'Status', 'Has drawing', 'Marked area', 'Replies', 'Created'];
  const lines = [header.map(csvCell).join(',')];
  top.forEach((c, i) => {
    lines.push(
      [
        i + 1,
        c.time_in !== null ? tc(c.time_in, fps) : '',
        c.time_out ? tc(c.time_out, fps) : '',
        c.author_name,
        c.body,
        c.completed ? 'Done' : 'Open',
        c.annotation ? 'Yes' : '',
        areaText(c.area),
        replies(c.id).map((r) => `${r.author_name}: ${r.body}`).join(' | '),
        new Date(c.created_at).toISOString(),
      ].map(csvCell).join(',')
    );
  });
  // BOM so Excel opens UTF-8 correctly.
  return { filename: `${name} comments.csv`, type: 'text/csv; charset=utf-8', body: '﻿' + lines.join('\r\n') };
}

export const ownerDisplayName = () => getSetting('owner_name') || 'Owner';
