import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { html, api, useStore, route, applyAppearance, adoptServerPrefs, me } from './lib.js';
import { Overlays, Spinner } from './components/ui.js';
import { OwnerApp } from './pages/OwnerApp.js';
import { ReviewApp } from './pages/ReviewApp.js';

// Google's standard "G", for the Sign in with Google button.
const googleG = html`<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

function Login({ session }) {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  return html`<div class="login">
    <div class="login-card">
      <img src="/icon-96.png" alt="" width="48" height="48" />
      <h1>Cutroom</h1>
      <p class="muted-text">Video review and approval, stored in your Google Drive.</p>
      ${session.mode === 'drive'
        ? html`<div class="gsi-wrap">
              <span class="gsi-glow" aria-hidden="true"></span>
              <a class="gsi-btn" href="/auth/google" data-native><span class="gsi-g">${googleG}</span><span class="gsi-label">Sign in with Google</span><span class="gsi-go" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span></a>
            </div>
          <p class="muted-text small">Cutroom only gets access to the files it creates in a “Cutroom” folder, never the rest of your Drive.</p>`
        : html`<form onSubmit=${async (e) => {
            e.preventDefault();
            try {
              await api('/auth/password', { method: 'POST', body: { password: pw } });
              location.reload();
            } catch (e2) {
              setMsg(e2.message);
            }
          }}>
            <input type="password" placeholder="Admin password" autofocus value=${pw} onInput=${(e) => setPw(e.target.value)} />
            ${msg && html`<div class="err">${msg}</div>`}
            <button class="btn btn-primary btn-lg" disabled=${!pw}>Sign in</button>
            <p class="muted-text small">Local mode: files are stored on this server. See README to connect Google Drive.</p>
          </form>`}
    </div>
  </div>`;
}

function App() {
  const r = useStore(route);
  const [session, setSession] = useState(null);
  const review = r.path.match(/^\/r\/([\w-]+)/);
  useEffect(() => {
    if (!review)
      api('/api/session')
        .then((s) => {
          if (s.authenticated) {
            adoptServerPrefs(s.prefs);
            me.set({ name: s.ownerName, avatar: s.ownerAvatar, title: s.ownerTitle });
          }
          setSession(s);
        })
        .catch(() => setSession({ authenticated: false, mode: 'local' }));
  }, [!!review]);
  if (review) return html`<${ReviewApp} token=${review[1]} /><${Overlays} />`;
  if (!session) return html`<div class="page-center"><${Spinner} size=${32} /></div>`;
  if (!session.authenticated) {
    // In Google Drive mode the public home page (served by the server at /) has the sign-in button.
    if (session.mode === 'drive') {
      location.replace('/');
      return html`<div class="page-center"><${Spinner} size=${32} /></div>`;
    }
    return html`<${Login} session=${session} />`;
  }
  return html`<${OwnerApp} session=${session} /><${Overlays} />`;
}

applyAppearance();
render(html`<${App} />`, document.getElementById('app'));
