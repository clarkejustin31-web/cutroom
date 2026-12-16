# Cutroom

Video review and approval that keeps your files in **your own Google Drive**. It works much like Frame.io:

- **Upload** videos, images, audio and PDFs by dragging them in. Large files upload in 8 MB pieces, retry by themselves if the connection drops, and go straight from the browser to Google Drive.
- **Version stacks.** Drag one file onto another to stack it as a new version (V1, V2, V3…), or drop a new file on a card. You can reorder, unstack and compare versions side by side.
- **Client review links.** Clients need no account. They open a link, enter their name, and leave comments pinned to the exact frame, with drawings (pen, arrow, box, circle). They can reply, approve, or request changes. Each link can have a password, an expiry date, and separate on/off switches for downloads, comments, approvals and showing older versions.
- **Frame-accurate player.** It shows SMPTE timecode, detects the frame rate, and supports stepping frame by frame, timeline markers, ranged comments and keyboard shortcuts (J/K/L, arrow keys, C to comment).
- **Your side.** You get "N new" badges for unread feedback, statuses (In progress, Needs review, Changes requested, Approved), and can mark comments done. Comments export to CSV, plain text, or a marker EDL for DaVinci Resolve.
- **A 500 GB allowance** that you can change in Settings. Uploads that would go over it are refused.

Cutroom has one owner (you). Clients only ever see what is inside the link you send them.

---

## 1. Run it on your computer (2 minutes)

You need [Node.js 22.13 or newer](https://nodejs.org).

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000. Without Google set up, Cutroom stores files on your own disk. It prints a password when it starts; set `ADMIN_PASSWORD` in `.env` to choose your own. This is fine for trying it out. For Google Drive, follow step 2.

## 2. Connect Google Drive

Cutroom uses Google's narrowest Drive permission (`drive.file`). It can only see and change files **it created**: a folder named `Cutroom` in your My Drive, with one sub-folder per project. It cannot read anything else in your Drive.

### 2a. Create Google sign-in credentials (one time, about 10 minutes)

1. Go to https://console.cloud.google.com and create a project (any name, e.g. "Cutroom").
2. **APIs & Services → Library**: search for **Google Drive API** and click **Enable**.
3. Open **Google Auth Platform** (shown as "OAuth consent screen" in some accounts) and click **Get started**:
   - App name: `Cutroom`. Support email: yours.
   - Audience: **External**.
   - Finish the wizard.
4. **Data access → Add or remove scopes**: tick `.../auth/drive.file`, plus `openid`, `email` and `profile`. Save.
5. **Audience → Publish app** (set it to *In production*).
   **Don't skip this.** While an app is in *Testing*, Google expires its access after 7 days and you would have to sign in again every week. These scopes don't need Google's review. If you see a "Google hasn't verified this app" screen when signing in, click **Advanced → Go to Cutroom**; it's your own app.
6. **Clients → Create client**:
   - Type **Web application**.
   - Under **Authorized redirect URIs**, add your address followed by `/auth/google/callback`, for example:
     - `https://review.yourstudio.com/auth/google/callback` (where you host it)
     - `http://localhost:3000/auth/google/callback` (for testing on your computer)
7. Copy the **Client ID** and **Client secret**.

### 2b. Tell Cutroom

Copy `.env.example` to `.env` and fill in:

```ini
PUBLIC_URL=https://review.yourstudio.com
GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
OWNER_EMAIL=you@gmail.com
STORAGE_LIMIT_GB=500
```

Restart Cutroom, click **Sign in with Google**, and allow access. Only the `OWNER_EMAIL` account can sign in.

### About the 500 GB

`STORAGE_LIMIT_GB` is Cutroom's own cap: it stops uploads once your files add up to that much. The space itself comes from your Google account, so the account needs at least that much free. The free 15 GB isn't enough; Google One's 2 TB plan covers it. **Settings** shows both Cutroom's usage and how much space your Drive actually has left.

## 3. Put it online so clients can open your links

Clients need to reach Cutroom over the internet with `https://`. Pick one:

- **Render** (easiest): push this folder to a GitHub repository, then in Render choose **New → Blueprint** and select it. `render.yaml` sets everything up, including a small disk for the database. Fill in `PUBLIC_URL`, the Google values and `OWNER_EMAIL` when asked, then add the Render URL's `/auth/google/callback` to your Google client (step 2a.6).
- **Any Docker host** (Railway, Fly.io, a VPS): build the included `Dockerfile` and mount a persistent volume at `/data`.
- **Your own computer + [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)** (free): run `npm start` and point a tunnel at `localhost:3000`. The computer has to stay on.

**Bandwidth.** Uploads go straight from the uploader's browser to Google; if that's blocked, Cutroom automatically relays them through the server. Playback and downloads always stream from Drive **through** the server, so every minute a client watches uses your host's bandwidth. Check your plan's allowance if you send out a lot of long or high-bitrate cuts.

## Using it

| To… | Do this |
|---|---|
| Upload | Drag files onto a project, or click **Upload** |
| Make a new version | Drag a file onto an existing card, or drag one card onto another |
| Manage versions | Open the file → version menu (V2 ▾) → **Manage versions** / **Compare** |
| Send to a client | **Share** on a file, folder or project → **Create review link** |
| See all links | **Links** at the top of a project: copy, edit, disable, view counts |
| Comment on a frame | Pause, press **C**, type, press **Enter**. The pen icon draws on the frame |
| Comment on a range | In the comment box, click the range button (next to the timecode) at the in-point, then move the playhead to the out-point |
| Export notes | Comments panel → **All comments ▾** → CSV, text, or Resolve markers (EDL) |

When a new version is stacked, an *Approved* or *Changes requested* status goes back to *Needs review*. Review links always open the newest version.

### Which video formats play?

Browsers can play **H.264 / H.265 MP4 or MOV**, WebM, and most images and audio. **ProRes, DNxHR and RAW won't preview in any browser.** They still upload, store and download, but show a "can't preview" badge. Export an H.264 review copy for clients. Cutroom doesn't re-encode anything; it plays exactly the file you upload.

## Good to know

- **Database.** Comments, versions, links and thumbnails live in `data/cutroom.db` (or `/data` in Docker). Your videos are in Drive. Back up the database now and then: stop Cutroom and copy the `data` folder.
- **Changing files in Drive.** Cutroom finds files by their Drive ID, so renaming or moving them in Drive is fine. Deleting them in Drive breaks playback in Cutroom.
- **Deleting in Cutroom** moves the file to your **Drive trash**, so you can still restore it for 30 days.
- **Revoking access.** You can remove Cutroom's access at https://myaccount.google.com/permissions. **Settings → Reconnect Google Drive** signs you in again.
- **Security.** Review links are long random addresses; add a password and expiry for anything sensitive. You can switch a link off at any time.
- **Not included:** team members/multiple owners, email notifications (new feedback shows as badges; an open file checks for new comments every 15 seconds, project pages every 30), and server-side transcoding.

## Settings reference (`.env`)

| Name | Default | What it does |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:PORT` | The address clients use; review links and the Google redirect are built from it |
| `PORT` | `3000` | Port to listen on |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | From step 2a. When set, files are stored in Drive |
| `OWNER_EMAIL` | — | The only Google account allowed to sign in |
| `OPERATOR_NAME` | — | Your name or studio name, shown on the public home page, Privacy Policy and Terms |
| `SUPPORT_EMAIL` | — | Contact address shown publicly on those pages (Google verification needs one) |
| `RESEND_API_KEY` | — | Turns on email alerts (Settings → Notifications), sent through [Resend](https://resend.com). The in-app bell works without it |
| `MAIL_FROM` | `Cutroom <onboarding@resend.dev>` | Sender for alert emails. Resend's test sender only delivers to your own Resend account's address until you verify a domain |
| `STORAGE_LIMIT_GB` | `500` | Cutroom's storage cap (also editable in Settings) |
| `DRIVE_FOLDER_NAME` | `Cutroom` | Name of the top folder in your Drive |
| `DATA_DIR` | `./data` | Where the database is kept |
| `SESSION_SECRET` | generated | Signs login cookies and media links |
| `ADMIN_PASSWORD` | generated | Sign-in password, used only without Google |
| `DIRECT_UPLOADS` | `true` | `false` sends every upload through the server |

## Tests

```bash
npm test
```

Runs the app in headless Chromium twice:

- **Against a stand-in for Google's sign-in and Drive APIs.** It checks sign-in, chunked uploads straight to Drive, the relay fallback, streaming with seeking, comments and drawings, password-protected review links, stacking, the storage cap, exports, deletion to trash, and that a different Google account is refused.
- **In local-disk mode.**

It needs Playwright with Chromium and `ffmpeg` (used to make the test clips).
