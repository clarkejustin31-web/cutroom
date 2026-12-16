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
export const pageCsp = [
  "default-src 'none'",
  "style-src 'self'",
  "img-src 'self' data:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ');

const googleG = `<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

const googleButton = (extra = '') =>
  `<a class="gsi-btn ${extra}" href="/auth/google">${googleG}<span>Sign in with Google</span></a>`;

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

function layout({ title, description, body, path = '/' }) {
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
<meta name="theme-color" content="#0d0d12">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/site.css">
</head>
<body>
<header class="site-header">
  <div class="wrap header-row">
    <a class="brand" href="/"><img src="/favicon.svg" alt="" width="28" height="28"><span>Cutroom</span></a>
    <nav class="site-nav">
      <a href="/#features">Features</a>
      <a href="/#how">How it works</a>
      <a href="/#privacy">Your data</a>
      <a class="nav-signin" href="/auth/google">Sign in</a>
    </nav>
  </div>
</header>
${body}
<footer class="site-footer">
  <div class="wrap footer-row">
    <div class="footer-brand"><img src="/favicon.svg" alt="" width="22" height="22"><span>Cutroom</span></div>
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
export function homePage({ authError } = {}) {
  const features = [
    ['frame', 'Comments on the exact frame', 'Reviewers pause anywhere and leave a note pinned to that frame, or to a range. Every comment shows SMPTE timecode and jumps the player straight to it.'],
    ['pen', 'Draw on the picture', 'Arrows, boxes, circles and a pen, in six colours, so “move this a bit left” finally means one thing.'],
    ['layers', 'Versions and side-by-side compare', 'Stack V1, V2, V3 of a cut on one card, see what changed, and compare any two versions next to each other.'],
    ['link', 'Review links, no accounts', 'Send a link. Clients enter their name and start reviewing. Add a password, an expiry date, and switch downloads, comments or approvals on and off.'],
    ['check', 'Approvals you can see at a glance', 'Clients approve or ask for changes in one click. Track every file as In progress, Needs review, Changes requested or Approved, with “new” badges for unread feedback.'],
    ['export', 'Straight back into your edit', 'Export comments as CSV, plain text, or a marker EDL that drops onto your timeline in DaVinci Resolve.'],
  ];
  const steps = [
    ['Sign in with Google', 'Cutroom creates one folder called “Cutroom” in your Google Drive. That folder is the only place it can see.'],
    ['Upload your cut', 'Drag in videos, images, audio or PDFs. Large files go up in pieces, straight to your Drive, and resume if your connection drops.'],
    ['Send a review link', 'Choose what the client can do, add a password if you like, and copy the link.'],
    ['Get notes, then approval', 'Comments arrive frame by frame. Fix, upload V2 on top, and repeat until it says Approved.'],
  ];
  const body = `<main>
<section class="hero">
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <p class="eyebrow">Video review and approval</p>
      <h1>Feedback on every frame. Files that stay in your Drive.</h1>
      <p class="lead">Cutroom is a private review room for editors and studios. Upload a cut, send your client a link, and get comments pinned to exact frames, drawings and sign-off, without asking anyone to create an account.</p>
      ${authError ? `<div class="alert" role="alert">${esc(authError)}</div>` : ''}
      <div class="cta-row">
        ${googleButton('gsi-lg')}
        <a class="btn-ghost" href="#how">See how it works</a>
      </div>
      <p class="note">Got a review link from your editor? Just open it. You don't need an account or a password unless they set one.</p>
    </div>
    <div class="mock" aria-hidden="true">
      <div class="mock-top"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="mock-title">Brand film — V3</span><span class="pill pill-ok">Approved</span></div>
      <div class="mock-frame">
        <div class="mock-sun"></div><div class="mock-hill h1"></div><div class="mock-hill h2"></div>
        <div class="mock-logo">LOGO</div><div class="mock-draw"></div>
        <div class="mock-tc">00:00:09:01</div>
      </div>
      <div class="mock-timeline"><div class="mock-progress"></div><i class="m1"></i><i class="m2"></i><i class="m3"></i><i class="m4 hot"></i></div>
      <div class="mock-comments">
        <div class="mc"><b>Maya</b><span class="tc">00:00:04:12</span><p>Can we hold this shot for two more frames?</p></div>
        <div class="mc mc-hot"><b>Dev</b><span class="tc">00:00:09:01</span><p>Logo is clipping on the right edge. Circled it.</p></div>
      </div>
    </div>
  </div>
</section>

<section id="features" class="section">
  <div class="wrap">
    <h2>Everything a review round needs</h2>
    <p class="section-lead">Built for the back-and-forth between an editor and the people who sign off on the cut.</p>
    <div class="feature-grid">
      ${features.map(([i, t, d]) => `<article class="feature"><div class="feature-icon">${icon(ICONS[i])}</div><h3>${t}</h3><p>${d}</p></article>`).join('\n      ')}
    </div>
  </div>
</section>

<section id="how" class="section section-alt">
  <div class="wrap">
    <h2>How it works</h2>
    <ol class="steps">
      ${steps.map(([t, d], n) => `<li><span class="step-n">${n + 1}</span><h3>${t}</h3><p>${d}</p></li>`).join('\n      ')}
    </ol>
  </div>
</section>

<section id="privacy" class="section">
  <div class="wrap privacy-grid">
    <div>
      <h2>Your files stay yours</h2>
      <p class="section-lead">Cutroom stores your media in your own Google Drive and asks Google for the narrowest Drive permission there is.</p>
      <a class="text-link" href="/privacy">Read the Privacy Policy →</a>
    </div>
    <ul class="facts">
      <li>${icon(ICONS.drive)}<div><b>Only its own folder.</b> Cutroom uses Google's <code>drive.file</code> permission. It can see and change only the files it creates in its “Cutroom” folder, never anything else in your Drive.</div></li>
      <li>${icon(ICONS.lock)}<div><b>Private by default.</b> Nothing is public. People see a file only through a review link you create, and you can add a password, set an expiry date or switch a link off at any time.</div></li>
      <li>${icon(ICONS.check)}<div><b>No ads, no tracking.</b> We don't sell or share your data, show ads, use analytics cookies, or use your files to train AI models.</div></li>
      <li>${icon(ICONS.export)}<div><b>Leave whenever you want.</b> Your files are ordinary files in your Drive. Remove Cutroom's access at any time from your <a href="https://myaccount.google.com/permissions">Google Account permissions</a>.</div></li>
    </ul>
  </div>
</section>

<section class="section cta-band">
  <div class="wrap cta-band-inner">
    <h2>Ready for the next review round?</h2>
    ${googleButton('gsi-lg')}
  </div>
</section>
</main>`;
  return layout({
    title: 'Cutroom: video review and approval in your Google Drive',
    description: 'Upload a cut, send a review link, and get frame-accurate comments, drawings and approvals. Your files stay in your own Google Drive.',
    body,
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
  <li>with service providers that run Cutroom on our behalf: Google (sign-in and Drive storage), Render (hosting) and, only if the owner turns on email alerts, Resend (resend.com), which delivers those emails. An alert email contains the reviewer's name, what they did, the file name and up to 300 characters of the comment, and is sent only to the owner's chosen address;</li>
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
