// A small stand-in for Google's OAuth + Drive v3 endpoints, used by the end-to-end test.
// It follows the documented behaviour of resumable uploads (308 + Range), byte-range downloads,
// appProperties, trashing, and CORS on upload session URLs.
import http from 'node:http';
import crypto from 'node:crypto';

export function startFakeGoogle({ port, email = 'owner@example.com', cors = true, exposeRange = false }) {
  const files = new Map(); // id -> { id, name, mimeType, parents, appProperties, trashed, data: Buffer }
  const sessions = new Map(); // sid -> { meta, size, chunks: Buffer[], received, origin }
  const tokens = new Set();
  const state = { cors, exposeRange, email, requests: [] };
  const id = () => crypto.randomBytes(9).toString('base64url');
  const base = `http://localhost:${port}`;

  const readBody = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
  const json = (res, status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
  const authed = (req) => tokens.has(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  const pick = (f, fields) => {
    const all = { id: f.id, name: f.name, mimeType: f.mimeType, size: String(f.data?.length ?? 0), trashed: f.trashed, parents: f.parents, appProperties: f.appProperties };
    if (!fields) return { id: f.id, name: f.name, mimeType: f.mimeType };
    const out = {};
    for (const k of fields.split(',')) if (k in all) out[k] = all[k];
    return out;
  };
  const corsHeaders = (origin) => (state.cors && origin ? { 'access-control-allow-origin': origin, ...(state.exposeRange ? { 'access-control-expose-headers': 'Range' } : {}) } : {});

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const p = url.pathname;
    state.requests.push(`${req.method} ${p}`);
    try {
      // ---------- OAuth ----------
      if (p === '/o/oauth2/v2/auth') {
        const to = new URL(url.searchParams.get('redirect_uri'));
        to.searchParams.set('code', 'fake-code');
        to.searchParams.set('state', url.searchParams.get('state'));
        res.writeHead(302, { location: to.toString() });
        return res.end();
      }
      if (p === '/token' && req.method === 'POST') {
        const b = new URLSearchParams((await readBody(req)).toString());
        const t = 'at-' + id();
        tokens.add(t);
        const out = { access_token: t, expires_in: 3600, token_type: 'Bearer', scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive.file' };
        if (b.get('grant_type') === 'authorization_code') out.refresh_token = 'rt-fake';
        else if (b.get('refresh_token') !== 'rt-fake') return json(res, 400, { error: 'invalid_grant' });
        return json(res, 200, out);
      }
      if (p === '/userinfo') return authed(req) ? json(res, 200, { email: state.email, email_verified: true, name: 'Test Owner' }) : json(res, 401, {});

      // ---------- resumable upload sessions (no auth: the URL is the credential) ----------
      const sm = p.match(/^\/upload\/session\/([\w-]+)$/);
      if (sm) {
        const s = sessions.get(sm[1]);
        const origin = req.headers.origin;
        const ch = s && origin && s.origin === origin ? corsHeaders(origin) : {};
        if (req.method === 'OPTIONS') {
          if (!Object.keys(ch).length) { res.writeHead(403); return res.end(); }
          res.writeHead(200, { ...ch, 'access-control-allow-methods': 'PUT, DELETE', 'access-control-allow-headers': 'content-range, content-type', 'access-control-max-age': '3600' });
          return res.end();
        }
        if (!s) { res.writeHead(404, ch); return res.end('no session'); }
        if (req.method === 'DELETE') { sessions.delete(sm[1]); res.writeHead(499, ch); return res.end(); }
        const body = await readBody(req);
        const cr = String(req.headers['content-range'] || '');
        let m;
        if ((m = cr.match(/^bytes (\d+)-(\d+)\/(\d+)$/))) {
          const start = Number(m[1]);
          if (start !== s.received) { /* out of order: ignore bytes, report what we have */ }
          else { s.chunks.push(body); s.received += body.length; }
        } else if (!/^bytes \*\/\d+$/.test(cr)) { res.writeHead(400, ch); return res.end('bad content-range'); }
        if (s.received >= s.size) {
          const f = { id: id(), ...s.meta, trashed: false, data: Buffer.concat(s.chunks) };
          files.set(f.id, f);
          sessions.delete(sm[1]);
          s.done = f;
          return json(res, 200, pick(f, s.fields), ch);
        }
        res.writeHead(308, { ...ch, ...(s.received ? { range: `bytes=0-${s.received - 1}` } : {}) });
        return res.end();
      }

      if (!authed(req)) return json(res, 401, { error: { message: 'Invalid Credentials' } });

      if (p === '/upload/drive/v3/files' && url.searchParams.get('uploadType') === 'resumable') {
        const meta = JSON.parse((await readBody(req)).toString() || '{}');
        const sid = id();
        sessions.set(sid, { meta, size: Number(req.headers['x-upload-content-length']), chunks: [], received: 0, origin: req.headers.origin, fields: url.searchParams.get('fields') });
        res.writeHead(200, { location: `${base}/upload/session/${sid}` });
        return res.end();
      }
      if (p === '/drive/v3/about') return json(res, 200, { user: { emailAddress: email, displayName: 'Test Owner' }, storageQuota: { limit: String(2 * 1024 ** 4), usage: String([...files.values()].reduce((n, f) => n + (f.data?.length || 0), 0)) } });
      if (p === '/drive/v3/files' && req.method === 'POST') {
        const meta = JSON.parse((await readBody(req)).toString());
        const f = { id: id(), ...meta, trashed: false, data: null };
        files.set(f.id, f);
        return json(res, 200, pick(f, url.searchParams.get('fields')));
      }
      const fm = p.match(/^\/drive\/v3\/files\/([\w-]+)$/);
      if (fm) {
        const f = files.get(fm[1]);
        if (!f) return json(res, 404, { error: { message: 'File not found' } });
        // Like Drive: trashing a folder trashes what's inside it, and restoring it
        // restores those too (but not files that were trashed on their own).
        const descendants = (pid) => [...files.values()].filter((x) => x.parents?.includes(pid)).flatMap((x) => [x, ...descendants(x.id)]);
        if (req.method === 'PATCH') {
          const body = JSON.parse((await readBody(req)).toString());
          if (body.trashed === true && !f.trashed) {
            for (const d of descendants(f.id)) if (!d.trashed) d.trashed = true;
            f.explicitlyTrashed = true;
          }
          if (body.trashed === false && f.trashed) {
            for (const d of descendants(f.id)) if (d.trashed && !d.explicitlyTrashed) d.trashed = false;
            f.explicitlyTrashed = false;
          }
          Object.assign(f, body);
          return json(res, 200, pick(f, url.searchParams.get('fields')));
        }
        if (req.method === 'DELETE') {
          for (const d of [f, ...descendants(f.id)]) files.delete(d.id);
          res.writeHead(204);
          return res.end();
        }
        if (url.searchParams.get('alt') === 'media') {
          const total = f.data.length;
          const m = String(req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
          if (!m) { res.writeHead(200, { 'content-type': f.mimeType, 'content-length': total }); return res.end(f.data); }
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
          if (start >= total) { res.writeHead(416, { 'content-range': `bytes */${total}` }); return res.end(); }
          res.writeHead(206, { 'content-type': f.mimeType, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${total}` });
          return res.end(f.data.subarray(start, end + 1));
        }
        return json(res, 200, pick(f, url.searchParams.get('fields')));
      }
      json(res, 404, { error: { message: 'Not found: ' + p } });
    } catch (e) {
      json(res, 500, { error: { message: e.message } });
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, files, sessions, state, close: () => new Promise((r) => server.close(r)) })));
}
