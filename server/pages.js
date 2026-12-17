// Public pages: home, privacy policy, terms. Plain HTML, no scripts, so they load
// fast, work for crawlers and Google's reviewers, and run under a strict CSP.
import { config } from './config.js';

const UPDATED = '16 December 2026';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const host = () => {
  try {
    return new URL(config.publicUrl).host;
  } catch {
    return 'this site';
  }
};
const operator = () => config.operatorName || 'the owner of this Cutroom service';
const contactLink = () =>
  config.supportEmail ? `<a href="mailto:${esc(config.supportEmail)}">${esc(config.supportEmail)}</a>` : 'the operator of this Cutroom service';
const contactSection = () => (config.supportEmail ? `<h2>Contact</h2>\n<p>Email ${contactLink()}.</p>` : '');

// No scripts at all on these pages.
const kit = config.adobeFontsKit;
export const pageCsp = [
  "default-src 'none'",
  kit ? "style-src 'self' https://use.typekit.net https://p.typekit.net" : "style-src 'self'",
  kit ? 'font-src https://use.typekit.net' : '',
  "img-src 'self' data:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
]
  .filter(Boolean)
  .join('; ');

const googleG = `<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

// Pill button in Google's dark theme (fill #131314, standard G on white, Google's wording),
// with a glow that runs around its edge and a light sweep. All CSS: these pages run no scripts.
const googleButton = () =>
  `<div class="gsi-wrap"><span class="gsi-glow" aria-hidden="true"></span><a class="gsi-btn" href="/auth/google"><span class="gsi-g">${googleG}</span><span class="gsi-label">Sign in with Google</span><span class="gsi-go" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span></a></div>`;

const icon = (d) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  frame: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 15h18M8 19v-4"/>',
  pen: '<path d="M4 20l4-1 11-11-3-3L5 16l-1 4z"/><path d="M14 6l3 3"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  export: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  drive: '<path d="M8 4h8l6 10-4 6H6l-4-6 6-10z"/><path d="M8 4l6 10h8M2 14h12l-4 6"/>',
};

// Google Drive's mark, shown where Cutroom connects to Drive.
const driveLogo = `<svg class="drive-logo" viewBox="0 0 87.3 78" aria-hidden="true"><path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/><path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/><path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>`;

// The looping picture beside the sign-in: Drive gets connected, storage appears, files land in a project.
// Plain markup animated by site.css (no scripts, no inline styles: the page's CSP allows neither).
function demoScene() {
  const wave = Array.from({ length: 30 }, (_, i) => {
    const h = Math.round(8 + 30 * Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.21)));
    return `<rect x="${i * 6}" y="${(40 - h) / 2}" width="3.2" height="${h}" rx="1.6"/>`;
  }).join('');
  const card = (n, thumb, title, sub) =>
    `<div class="dc dc${n}"><div class="dc-in"><div class="dt">${thumb}</div><div class="dm"><b>${title}</b><span>${sub}</span></div></div></div>`;
  const film = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>';
  const tick = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  return `<div class="demo">
      <div class="demo-top">
        <img class="demo-logo" src="/icon-96.png" alt="">
        <span class="demo-title">Brand film</span>
        <span class="demo-drive"><span class="dd-off">No storage yet</span><span class="dd-on">${driveLogo}Drive connected</span></span>
        <span class="demo-people"><i class="p1">T</i><i class="p2">J</i><i class="p3">M</i></span>
        <span class="demo-btn">Share</span><span class="demo-btn blue">Upload</span>
      </div>
      <div class="demo-tabs"><span class="on">Media</span><span>Links</span><span class="demo-meter"><span class="dm-text"><b class="demo-gb"></b> of 2 TB</span><span class="dm-bar"><i></i></span></span></div>
      <div class="demo-grid">
        ${card(1, '<div class="dimg i-marble"></div><span class="dchip"><i class="amber"></i>Needs review</span><span class="ddur">05:10</span>', 'Opening.mov', 'Thomas · 21.4 GB')}
        ${card(2, '<div class="dimg i-plant"></div><span class="ddur">03:42</span>', 'Interview.mov', 'Jakub · 34.0 GB')}
        ${card(3, '<div class="dfold"><div class="dimg i-sunset"></div><div class="dside"><div class="dimg i-sky"></div><b>+4</b></div></div>', 'Selects', '6 files')}
        ${card(4, `<div class="dwave"><span class="dplay"></span><svg class="dw" viewBox="0 0 180 40" preserveAspectRatio="none">${wave}</svg><span class="ddur">01:17</span></div>`, 'Voiceover.wav', 'Thomas · 0.4 GB')}
        ${card(5, '<div class="dimg i-neon"></div><span class="dchip"><i class="blue"></i>In progress</span><span class="ddur">02:14</span>', 'Grade_v2.mov', 'Jakub · 28.7 GB')}
        ${card(6, `<div class="dup"><span class="dtile">${film}</span><span class="dbar"><i></i></span></div><div class="dimg i-flower"></div><span class="ddur">04:08</span>`, 'Final_cut.mov', 'You · 35.5 GB')}
      </div>
      <div class="demo-connect"><div class="dcn">${driveLogo}<b>Connect Google Drive</b><span>Uploads are saved to your own Drive.</span><span class="dcn-btn"><span class="dcn-a">Connect</span><span class="dcn-b">${tick}Connected</span></span></div></div>
      <div class="demo-toast">${driveLogo}<span><b>2 TB</b> of room, from your Drive</span></div>
      <svg class="demo-cursor" viewBox="0 0 24 24"><path d="M5 3l14 7.2-6.3 1.8L9.6 18z" fill="#fff" stroke="#0b0d12" stroke-width="1.4" stroke-linejoin="round"/></svg>
    </div>`;
}

function layout({ title, description, body, path = '/', home = false }) {
  const canonical = `${config.publicUrl}${path}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canonical)}">
<meta name="theme-color" content="#04060b">
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/favicon-48.png" sizes="48x48" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
${kit ? `<link rel="stylesheet" href="https://use.typekit.net/${kit}.css">\n` : ''}<link rel="stylesheet" href="/css/site.css">
</head>
<body id="top"${home ? ' class="home"' : ''}>
${home ? '' : `<header class="site-header">
  <div class="wrap header-row">
    <a class="brand" href="/"><img src="/icon-96.png" alt="" width="28" height="28"><span>Cutroom</span></a>
    <nav class="site-nav">
      <a href="/#about">About</a>
      <a class="nav-signin" href="/auth/google">Sign in</a>
    </nav>
  </div>
</header>`}
${body}
<footer class="site-footer">
  <div class="wrap footer-row">
    <div class="footer-brand"><img src="/icon-96.png" alt="" width="22" height="22"><span>Cutroom</span></div>
    <nav>
      <a href="/privacy">Privacy Policy</a>
      <a href="/terms">Terms of Service</a>
      ${config.supportEmail ? `<a href="mailto:${esc(config.supportEmail)}">Contact</a>` : ''}
    </nav>
    <p class="fine">&copy; ${new Date().getFullYear()} Cutroom. Cutroom's use of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
  </div>
</footer>
</body>
</html>`;
}

// ---------------- home ----------------
// The first screen is a split: sign-in on the left, the tagline and a small looping picture of a
// review (a note, a drawn box, a client's cursor, an approval) on the right. Everything
// else (what Cutroom does, how it works, what happens to your data) sits below it, under
// "About", because Google's reviewers need the home page itself to describe the app.
export function homePage({ authError } = {}) {
  const features = [
    ['frame', 'Frame-accurate comments', 'Notes pinned to the exact frame or range, with timecode.'],
    ['pen', 'Draw on the picture', 'Arrows, boxes, circles and a pen, so “a bit left” means one thing.'],
    ['layers', 'Versions and compare', 'Stack V1, V2, V3 on one card and compare any two side by side.'],
    ['link', 'Review links, no accounts', 'Clients open a link and start. Add a password or an expiry date.'],
    ['check', 'Approvals at a glance', 'Approve or ask for changes in one click, and see where every file stands.'],
    ['export', 'Back into your edit', 'Export comments as CSV, text, or markers for DaVinci Resolve.'],
  ];
  const steps = [
    ['Sign in with Google', 'Cutroom makes one “Cutroom” folder in your Drive. It can only see that folder.'],
    ['Upload your cut', 'Videos, images, audio or PDFs go straight to your Drive.'],
    ['Send a review link', 'Choose what the client can do, and copy the link.'],
    ['Get notes, then approval', 'Fix, upload V2 on top, repeat until it says Approved.'],
  ];
  const body = `<main>
<section class="split">
  <div class="split-left">
    <a class="split-brand" href="/"><img src="/icon-96.png" alt="" width="30" height="30"><span>Cutroom</span></a>
    <div class="signin">
      <h1>Welcome</h1>
      <p class="signin-sub">Sign in to continue to Cutroom.</p>
      ${authError ? `<div class="alert" role="alert">${esc(authError)}</div>` : ''}
      ${googleButton()}
      <p class="signin-note">Got a review link? Just open it. Reviewers don't need an account.</p>
    </div>
    <nav class="split-foot" aria-label="More">
      <a href="#about">About</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a>
    </nav>
  </div>
  <div class="split-right">
    <div class="pitch">
      <p class="pitch-q">Tired of paying for Pro just to get more storage?</p>
      <h2 class="pitch-h">Your Google Drive<br><span>is the limit.</span></h2>
      <p class="pitch-sub">Cutroom keeps every file in your own Drive. Nothing to upgrade.</p>
    </div>
    <div class="art" aria-hidden="true">
      ${demoScene()}
    </div>
  </div>
</section>

<section id="about" class="about">
  <div class="wrap about-wrap">
    <h2>About Cutroom</h2>
    <p class="about-lead">Cutroom is a private review room for video editors and studios. Upload a cut to your own Google Drive, send your client a link, and get comments pinned to exact frames, drawings and sign-off. Clients don't need an account.</p>

    <div class="mini-grid">
      ${features.map(([i, t, d]) => `<div class="mini">${icon(ICONS[i])}<div><b>${t}</b><p>${d}</p></div></div>`).join('\n      ')}
    </div>

    <h3 class="about-h">How it works</h3>
    <ol class="mini-steps">
      ${steps.map(([t, d]) => `<li><b>${t}</b><p>${d}</p></li>`).join('\n      ')}
    </ol>

    <h3 class="about-h">Your files stay yours</h3>
    <ul class="mini-facts">
      <li>${icon(ICONS.drive)}<p><b>Only its own folder.</b> Cutroom uses Google's <code>drive.file</code> permission, so it can see only the files it creates in its “Cutroom” folder.</p></li>
      <li>${icon(ICONS.lock)}<p><b>Private by default.</b> People see a file only through a review link you create. Add a password or switch a link off at any time.</p></li>
      <li>${icon(ICONS.check)}<p><b>No ads, no tracking.</b> We don't sell your data, use analytics cookies, or train AI on your files.</p></li>
      <li>${icon(ICONS.export)}<p><b>Leave whenever you want.</b> Your files are ordinary Drive files. Remove access from your <a href="https://myaccount.google.com/permissions">Google Account permissions</a>.</p></li>
    </ul>

    <p class="about-note">Got a review link from your editor? Just open it. You don't need an account or a password unless they set one.</p>
    <p class="about-links"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="#top">Back to top ↑</a></p>
  </div>
</section>
</main>`;
  return layout({
    title: 'Cutroom: video review, simplified',
    description: 'Upload a cut, send a review link, and get frame-accurate comments, drawings and approvals. Your files stay in your own Google Drive.',
    body,
    home: true,
  });
}

// ---------------- privacy ----------------
export function privacyPage() {
  const body = `<main class="doc wrap">
<h1>Privacy Policy</h1>
<p class="doc-meta">Last updated: ${UPDATED}</p>

<p>This policy explains what information Cutroom (${esc(host())}) collects, why, and what control you have over it. Cutroom is run by ${esc(operator())}. If you have a question or a request, contact ${contactLink()}.</p>

<h2>What Cutroom is</h2>
<p>Cutroom is a video review tool. One owner signs in with Google, uploads media, and creates review links. Reviewers open a link to watch the media and leave comments, drawings and approvals. Reviewers do not create accounts.</p>

<h2>Information we collect</h2>
<h3>From the owner's Google account</h3>
<ul>
  <li><b>Basic profile:</b> your name, email address and the address of your Google profile photo, through Google Sign-In (<code>openid</code>, <code>email</code> and <code>profile</code> scopes). We use them only to confirm that you are the account allowed to sign in, to show your name on comments you write, and, only if you choose “Use my Google photo” in your Cutroom profile, to copy that photo as your profile picture.</li>
  <li><b>Google Drive files that Cutroom creates:</b> through the <code>drive.file</code> scope, Cutroom can create, read, update and delete only files and folders that it created itself, in a folder named “Cutroom”. It cannot see or open any other file in your Drive.</li>
  <li><b>Access tokens:</b> Google gives Cutroom a token that lets it keep working with those files after you sign in. It is stored on our server and used only to upload, stream, rename and remove your Cutroom files.</li>
  <li><b>Your profile and settings:</b> the name, optional role and optional photo you set in your Cutroom profile, your appearance and layout choices, and your notification settings, including an email address for alerts if you add one.</li>
  <li><b>Notifications:</b> a record of what reviewers did (comments, replies, approvals, change requests and when a link was opened, with the reviewer's name), kept for 90 days so Cutroom can show them to you.</li>
</ul>
<h3>From reviewers</h3>
<ul>
  <li>The name you type when you open a review link, and your email address only if you choose to enter it.</li>
  <li>The comments, replies, drawings and approval decisions you leave, with the time you left them.</li>
  <li>A random identifier stored in your browser so you can edit or delete your own comments.</li>
  <li>A profile photo, only if you choose to add one. It is shrunk to a small square in your browser before it is uploaded, and shown next to your comments.</li>
</ul>
<h3>Technical information</h3>
<ul>
  <li>Our hosting provider keeps standard server logs, which include IP addresses, browser type and the pages requested, to keep the service running and secure.</li>
  <li>Cutroom uses only cookies that it needs to work: a sign-in cookie for the owner (30 days), a short-lived cookie that protects the Google sign-in step (10 minutes), and, for password-protected links, a cookie that remembers that you entered the password (7 days). It also saves a few preferences in your browser, such as your reviewer name, player volume, theme and layout. There are no analytics, advertising or third-party tracking cookies.</li>
</ul>

<h2>How we use Google user data</h2>
<p>Cutroom uses data from Google only to provide the features you use:</p>
<ul>
  <li>to store the files you upload in your own Google Drive, inside the Cutroom folder;</li>
  <li>to stream or download those files to you, and to reviewers who have a review link that you created;</li>
  <li>to rename, organise and remove those files when you do so in Cutroom (removed files go to your Drive's trash, where Google keeps them for 30 days);</li>
  <li>to confirm your identity when you sign in;</li>
  <li>to copy your Google profile photo into your Cutroom profile, only when you choose to.</li>
</ul>
<p>We do not use Google user data for advertising, we do not sell it, we do not use it to train artificial intelligence or machine-learning models, and no person at Cutroom reads it unless you ask us to for support, it is needed for security, or the law requires it.</p>
<p><b>Limited Use.</b> Cutroom's use and transfer of information received from Google APIs to any other app will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

<h2>Where data is stored</h2>
<ul>
  <li><b>Your media files</b> stay in your Google Drive. Cutroom streams them through its server when someone watches them, and does not keep copies.</li>
  <li><b>Project information</b>, such as project and file names, the Drive IDs of your files, small preview thumbnails, comments, profile photos, notifications, review links and settings, is stored in Cutroom's database on our server.</li>
  <li>The server is hosted by Render (render.com) in the United States. All traffic is encrypted with HTTPS.</li>
</ul>

<h2>Sharing</h2>
<p>We don't sell, rent or trade personal information. Information is shared only:</p>
<ul>
  <li>with reviewers, who see the files, comments and reviewer names inside the review link the owner sends them;</li>
  <li>with service providers that run Cutroom on our behalf: Google (sign-in and Drive storage), Render (hosting),${kit ? ' Adobe Fonts (which serves the typeface and counts page views for font licensing, without cookies),' : ''} and, only if the owner turns on email alerts, Resend (resend.com), which delivers those emails. An alert email contains the reviewer's name, what they did, the file name and up to 300 characters of the comment, and is sent only to the owner's chosen address;</li>
  <li>if the law requires it, or to protect the safety and security of our users and the service.</li>
</ul>

<h2>How long we keep data</h2>
<p>We keep project information until the owner deletes it in Cutroom. Notifications are deleted automatically after 90 days, and a profile photo is deleted as soon as you remove it. Deleting a project, file or comment in Cutroom removes it from our database, and moves the matching files to your Drive's trash. Server logs are kept for a limited time by our hosting provider.</p>

<h2>Your choices and rights</h2>
<ul>
  <li>You can delete projects, files, comments and review links at any time in Cutroom, remove your profile photo, and turn email alerts off.</li>
  <li>You can remove Cutroom's access to your Google account at any time at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>. Your files remain in your Drive.</li>
  <li>Reviewers can ask the owner, or contact ${contactLink()}, to correct or delete their comments and name.</li>
  <li>Depending on where you live, you may have the right to access, correct, export or delete your personal data, or to object to how we use it. Contact us and we'll respond within 30 days.</li>
</ul>

<h2>Security</h2>
<p>We use HTTPS everywhere, signed and HTTP-only cookies, hashed passwords for protected review links, limits on repeated password attempts, and the narrowest Google permissions that let Cutroom work. No system is perfectly secure, so please keep review links private and use a password for sensitive work.</p>

<h2>Children</h2>
<p>Cutroom is a professional tool and is not directed at children under 16. We don't knowingly collect their personal information.</p>

<h2>Changes</h2>
<p>If we change this policy, we'll update the date at the top of this page. Significant changes will also be shown in the app.</p>

${contactSection()}
</main>`;
  return layout({ title: 'Privacy Policy · Cutroom', description: 'How Cutroom collects, uses and protects information, including Google user data.', body, path: '/privacy' });
}

// ---------------- terms ----------------
export function termsPage() {
  const body = `<main class="doc wrap">
<h1>Terms of Service</h1>
<p class="doc-meta">Last updated: ${UPDATED}</p>

<p>These terms apply to your use of Cutroom at ${esc(host())}, which is run by ${esc(operator())}. By using Cutroom you agree to them. If you don't agree, please don't use the service.</p>

<h2>The service</h2>
<p>Cutroom lets its owner upload media to their own Google Drive, share it through review links, and collect comments and approvals from reviewers. Features may change over time.</p>

<h2>Your content</h2>
<p>You keep all rights to the files, comments and other content you upload or write. You give Cutroom only the permission it needs to store, process and show that content so the service works. You are responsible for having the rights to anything you upload and share, and for who you send review links to.</p>

<h2>Review links</h2>
<p>Anyone who has a review link can open it, unless it has a password or has expired. Keep links private, use passwords for sensitive work, and switch links off when a review is finished.</p>

<h2>Acceptable use</h2>
<p>Don't use Cutroom to break the law, infringe anyone's rights, upload malware, harass people, or try to get around its security or access other people's data.</p>

<h2>Google services</h2>
<p>Cutroom works with your Google account and Google Drive, so your use of those is also covered by Google's own terms. Cutroom's use of Google user data is described in our <a href="/privacy">Privacy Policy</a>.</p>

<h2>Availability and changes</h2>
<p>We work to keep Cutroom running and your data safe, but the service is provided “as is”, without guarantees that it will always be available or error-free. Your media always remains in your own Google Drive.</p>

<h2>Limitation of liability</h2>
<p>To the extent the law allows, Cutroom and its operator are not liable for indirect or consequential losses, or for loss of data, profits or business, arising from your use of the service.</p>

<h2>Ending use</h2>
<p>You can stop using Cutroom at any time and remove its access from your Google account. We may suspend access that breaks these terms.</p>

<h2>Changes to these terms</h2>
<p>We may update these terms. We'll change the date at the top of this page when we do.</p>

${contactSection()}
</main>`;
  return layout({ title: 'Terms of Service · Cutroom', description: 'The terms for using Cutroom.', body, path: '/terms' });
}
