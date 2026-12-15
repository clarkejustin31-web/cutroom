// End-to-end test: runs Cutroom in Google Drive mode against a fake Google server,
// then in local mode, and drives the real UI in headless Chromium.
//   npm test                       (needs Playwright + Chromium, and ffmpeg for test clips)
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startFakeGoogle } from './fake-google.mjs';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = await import('playwright'));
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cutroom-e2e-'));
const SHOTS = process.env.SHOTS_DIR || path.join(TMP, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const step = async (name, fn) => {
  process.stdout.write(`  • ${name} … `);
  await fn();
  passed++;
  console.log('ok');
};

// ---------- test media ----------
function makeClip(name, args) {
  const out = path.join(TMP, name);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args, out]);
  return out;
}
const clipA = makeClip('Interview_v1.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest']);
const clipB = makeClip('Interview_v2.mp4', ['-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=25:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast']);
// ~20 MB so the upload spans several 8 MB chunks
const clipBig = makeClip('Big_Cut.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-b:v', '16M', '-maxrate', '16M', '-bufsize', '8M']);

function startApp(env, port) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), PUBLIC_URL: `http://localhost:${port}`, DATA_DIR: path.join(TMP, `data-${port}`), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.log = () => log;
  return new Promise((resolve, reject) => {
    const t = setInterval(async () => {
      try {
        const r = await fetch(`http://localhost:${port}/healthz`);
        if (r.ok) {
          clearInterval(t);
          resolve(child);
        }
      } catch {}
    }, 150);
    child.on('exit', (code) => {
      clearInterval(t);
      reject(new Error(`server exited (${code}):\n${log}`));
    });
  });
}

function trackPage(page, errors, tag) {
  page.on('pageerror', (e) => errors.push(`[${tag}] ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_FAILED|CORS policy/.test(m.text()) && errors.push(`[${tag}] console: ${m.text()}`));
}

async function uploadViaUI(page, files) {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('.topbar button:has-text("Upload")')]);
  await fc.setFiles(files);
}

const browser = await chromium.launch();
const errors = [];
const cleanup = [];

try {
  // =====================================================================
  console.log('\nGoogle Drive mode');
  const G = 4710;
  const APP = 4700;
  const fake = await startFakeGoogle({ port: G, email: 'owner@example.com', cors: true });
  cleanup.push(() => fake.close());
  const app = await startApp(
    {
      STORAGE: 'drive',
      GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret',
      OWNER_EMAIL: 'Owner@Example.com',
      GOOGLE_API_BASE: `http://localhost:${G}`,
      GOOGLE_TOKEN_URL: `http://localhost:${G}/token`,
      GOOGLE_AUTH_URL: `http://localhost:${G}/o/oauth2/v2/auth`,
      GOOGLE_USERINFO_URL: `http://localhost:${G}/userinfo`,
    },
    APP
  );
  cleanup.push(() => app.kill());
  const A = `http://localhost:${APP}`;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  trackPage(page, errors, 'owner');
  const appRequests = [];
  page.on('request', (r) => appRequests.push(`${r.method()} ${new URL(r.url()).pathname}`));
  const call = (p, opts = {}) =>
    page.evaluate(
      async ([p, opts]) => {
        const r = await fetch(p, { method: opts.method || 'GET', headers: { 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [p, opts]
    );

  await step('signs in with Google and creates the Cutroom folder in Drive', async () => {
    await page.goto(A);
    await page.click('text=Sign in with Google');
    await page.waitForSelector('text=Welcome to Cutroom');
    const folders = [...fake.files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder');
    assert.deepEqual(folders.map((f) => f.name), ['Cutroom']);
  });

  let projectId;
  await step('uploads a video straight from the browser to Drive (resumable, in chunks)', async () => {
    projectId = (await call('/api/projects', { method: 'POST', body: { name: 'Acme Launch' } })).body.id;
    await page.goto(`${A}/p/${projectId}`);
    await page.waitForSelector('text=Drop videos here');
    const before = appRequests.length;
    await uploadViaUI(page, [clipBig]);
    await page.waitForSelector('.asset-card:has-text("Big_Cut")', { timeout: 90000 });
    const reqs = appRequests.slice(before);
    assert.ok(!reqs.some((r) => r.includes('/chunk')), 'bytes should not pass through the app server');
    const puts = fake.state.requests.filter((r) => r.startsWith('PUT /upload/session/'));
    assert.ok(puts.length >= 3, `expected several chunk PUTs, got ${puts.length}`);
    const file = [...fake.files.values()].find((f) => f.name === 'Big_Cut.mp4');
    assert.ok(file, 'file should exist in Drive');
    assert.equal(file.data.length, fs.statSync(clipBig).size);
    assert.ok(file.data.equals(fs.readFileSync(clipBig)), 'bytes in Drive match the original');
    const projFolder = [...fake.files.values()].find((f) => f.name === 'Acme Launch');
    assert.deepEqual(file.parents, [projFolder.id]);
    assert.ok(file.appProperties.cutroomUpload);
  });

  await step('falls back to relaying through the server when the browser cannot reach Google', async () => {
    fake.state.cors = false;
    const before = appRequests.length;
    await uploadViaUI(page, [clipA]);
    await page.waitForSelector('.asset-card:has-text("Interview_v1")', { timeout: 60000 });
    assert.ok(appRequests.slice(before).some((r) => r.includes('/chunk')), 'should relay chunks through the server');
    const file = [...fake.files.values()].find((f) => f.name === 'Interview_v1.mp4');
    assert.ok(file.data.equals(fs.readFileSync(clipA)));
    fake.state.cors = true;
  });

  await step('streams from Drive with seeking (HTTP range requests)', async () => {
    await page.click('.asset-card:has-text("Interview_v1")');
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 20000 });
    await page.evaluate(() => (document.querySelector('video').currentTime = 4.5));
    await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 4.5) < 0.1 && !document.querySelector('video').seeking);
    const fps = await page.locator('.controls .ctl-text').last().textContent();
    assert.equal(fps, '25 fps');
  });

  await step('owner leaves a time-coded comment with a drawing', async () => {
    await page.click('button[title="Draw on the frame"]');
    const b = await page.locator('.anno-layer').boundingBox();
    await page.mouse.move(b.x + 50, b.y + 50);
    await page.mouse.down();
    await page.mouse.move(b.x + 200, b.y + 150, { steps: 5 });
    await page.mouse.up();
    await page.fill('.composer textarea', 'Trim the pause here');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.comment:has-text("Trim the pause here") .tc-chip');
    assert.equal(await page.locator('.comment .tc-chip').first().textContent(), '00:00:04:12');
  });

  let shareUrl;
  await step('creates a password-protected review link that hides old versions', async () => {
    const assetId = page.url().split('/a/')[1].split('?')[0];
    const r = await call('/api/shares', { method: 'POST', body: { projectId, scope: 'asset', targetId: assetId, name: 'Client', password: 'letmein', showVersions: false } });
    assert.equal(r.status, 200);
    shareUrl = r.body.share.url;
  });

  const rctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const rv = await rctx.newPage();
  trackPage(rv, errors, 'reviewer');
  await step('client unlocks the link, comments and requests changes without an account', async () => {
    await rv.goto(shareUrl);
    await rv.fill('.gate input', 'nope');
    await rv.click('.gate button');
    await rv.waitForSelector('.gate .err');
    await rv.fill('.gate input', 'letmein');
    await rv.click('.gate button');
    await rv.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 20000 });
    assert.equal(await rv.locator('.comment').count(), 1);
    await rv.fill('.composer textarea', 'Can the logo be bigger?');
    await rv.keyboard.press('Enter');
    await rv.fill('.modal input >> nth=0', 'Dana from Acme');
    await rv.click('.modal button:has-text("Continue")');
    await rv.waitForSelector('.comment:has-text("Can the logo be bigger?")');
    await rv.click('button:has-text("Request changes")');
    await rv.waitForSelector('.c-event:has-text("requested changes")');
    await rv.screenshot({ path: path.join(SHOTS, 'drive-reviewer.png') });
  });

  await step('a reviewer cannot see or touch anything outside their link', async () => {
    const other = (await call(`/api/projects/${projectId}/contents`)).body.assets.find((a) => a.name === 'Big_Cut');
    const r = await rv.evaluate(async (u) => (await fetch(u)).status, `/api/r/${shareUrl.split('/r/')[1]}/assets/${other.id}`);
    assert.equal(r, 404);
    const r2 = await rv.evaluate(async () => (await fetch('/api/overview')).status);
    assert.equal(r2, 401);
  });

  await step('new client feedback shows up for the owner; stacking a new version hides V1 from the client', async () => {
    await page.goto(`${A}/p/${projectId}`);
    await page.waitForSelector('.badge-new');
    assert.match(await page.locator('.asset-card:has-text("Interview_v1") .badge-new').textContent(), /2 new/);
    assert.match(await page.locator('.asset-card:has-text("Interview_v1") .card-status').textContent(), /Changes requested/);
    await uploadViaUI(page, [clipB]);
    await page.waitForSelector('.asset-card:has-text("Interview_v2")', { timeout: 60000 });
    await page.dragAndDrop('.asset-card:has-text("Interview_v2")', '.asset-card:has-text("Interview_v1")');
    await page.waitForSelector('.asset-card.stacked .badge-version:has-text("V2")');
    assert.match(await page.locator('.asset-card.stacked .card-status').textContent(), /Needs review/);
    await page.screenshot({ path: path.join(SHOTS, 'drive-grid.png') });
    await rv.reload();
    await rv.waitForSelector('video');
    assert.equal(await rv.locator('.version-btn').count(), 0, 'reviewer should not get a version switcher');
    assert.equal(await rv.locator('.comment').count(), 0, 'V2 starts with no comments');
  });

  await step('enforces the storage allowance', async () => {
    await call('/api/settings', { method: 'PATCH', body: { storageLimitGb: 0.02 } });
    const r = await call('/api/uploads', { method: 'POST', body: { projectId, name: 'huge.mov', size: 50 * 1024 ** 3, mime: 'video/quicktime' } });
    assert.equal(r.status, 413);
    assert.match(r.body.error, /Not enough space/);
    await call('/api/settings', { method: 'PATCH', body: { storageLimitGb: 500 } });
    const s = await call('/api/settings');
    assert.equal(s.body.storageLimitGb, 500);
    assert.equal(s.body.account.email, 'owner@example.com');
  });

  await step('exports comments as CSV and Resolve EDL markers', async () => {
    const assetId = (await call(`/api/projects/${projectId}/contents`)).body.assets.find((a) => a.versionCount === 2).id;
    const v1 = (await call(`/api/assets/${assetId}`)).body.versions[0].id;
    const csv = await page.evaluate(async (u) => (await fetch(u)).text(), `/api/versions/${v1}/export?format=csv`);
    assert.match(csv, /Trim the pause here/);
    assert.match(csv, /Dana from Acme/);
    const edl = await page.evaluate(async (u) => (await fetch(u)).text(), `/api/versions/${v1}/export?format=edl&start=01:00:00:00`);
    assert.match(edl, /01:00:04:12 01:00:04:13/);
    assert.match(edl, /\|M:Owner|\|M:Test Owner/);
  });

  await step('deleting an asset sends its files to the Drive trash', async () => {
    const big = (await call(`/api/projects/${projectId}/contents`)).body.assets.find((a) => a.name === 'Big_Cut');
    await call(`/api/assets/${big.id}`, { method: 'DELETE' });
    await sleep(300);
    assert.equal([...fake.files.values()].find((f) => f.name === 'Big_Cut.mp4').trashed, true);
  });

  await step('refuses a Google account that is not the owner', async () => {
    const c2 = await browser.newContext();
    const p2 = await c2.newPage();
    fake.state.email = 'intruder@example.com';
    await p2.goto(A);
    await p2.click('text=Sign in with Google');
    await p2.waitForSelector('.err-box');
    assert.match(await p2.locator('.err-box').textContent(), /belongs to owner@example\.com/);
    fake.state.email = 'owner@example.com';
    await c2.close();
  });
  await rctx.close();
  await ctx.close();

  // =====================================================================
  console.log('\nLocal-disk mode');
  const LAPP = 4701;
  const local = await startApp({ STORAGE: 'local', ADMIN_PASSWORD: 'pw-test' }, LAPP);
  cleanup.push(() => local.kill());
  const lctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const lp = await lctx.newPage();
  trackPage(lp, errors, 'local');
  await step('signs in with the admin password, uploads and plays', async () => {
    await lp.goto(`http://localhost:${LAPP}`);
    await lp.fill('input[type=password]', 'pw-test');
    await lp.click('button:has-text("Sign in")');
    await lp.click('button:has-text("New project")');
    await lp.fill('.modal input', 'Local test');
    await lp.click('.modal button:has-text("Create project")');
    await lp.waitForSelector('text=Drop videos here');
    await uploadViaUI(lp, [clipA]);
    await lp.click('.asset-card:has-text("Interview_v1")', { timeout: 60000 });
    await lp.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 20000 });
    const saved = fs.readdirSync(path.join(TMP, `data-${LAPP}`, 'files'));
    assert.equal(saved.length, 1);
  });
  await lctx.close();

  assert.deepEqual(errors, [], 'browser errors:\n' + errors.join('\n'));
  console.log(`\nAll ${passed} checks passed. Screenshots: ${SHOTS}\n`);
} catch (e) {
  console.log('FAILED\n');
  console.error(e);
  if (errors.length) console.error('\nBrowser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  for (const f of cleanup.reverse()) await f();
}
