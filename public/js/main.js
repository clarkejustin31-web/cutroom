import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { html, api, useStore, route, applyAppearance, adoptServerPrefs, me } from './lib.js';
import { Overlays, Spinner } from './components/ui.js';
import { OwnerApp } from './pages/OwnerApp.js';
import { ReviewApp } from './pages/ReviewApp.js';
import { Icon } from './icons.js';

function Login({ session }) {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  return html`<div class="login">
    <div class="login-card">
      <img src="/favicon.svg" alt="" width="48" height="48" />
      <h1>Cutroom</h1>
      <p class="muted-text">Video review and approval, stored in your Google Drive.</p>
      ${session.mode === 'drive'
        ? html`<a class="btn btn-primary btn-lg google-btn" href="/auth/google" data-native><${Icon} name="drive" size=${18} />Sign in with Google</a>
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
