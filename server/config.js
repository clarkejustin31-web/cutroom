import fs from 'node:fs';
import path from 'node:path';

// Load .env from the project root if present (Node 22 has this built in).
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const port = Number(env.PORT || 3000);

export const config = {
  port,
  publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  dataDir: path.resolve(env.DATA_DIR || './data'),
  // "drive" stores files in Google Drive; "local" stores them on this server's disk.
  storage: (env.STORAGE || (env.GOOGLE_CLIENT_ID ? 'drive' : 'local')).toLowerCase(),
  // Trimmed: a stray space or newline pasted into a dashboard breaks Google sign-in.
  googleClientId: (env.GOOGLE_CLIENT_ID || '').trim(),
  googleClientSecret: (env.GOOGLE_CLIENT_SECRET || '').trim(),
  ownerEmail: (env.OWNER_EMAIL || '').trim().toLowerCase(),
  // Shown on the public home page, privacy policy and terms.
  operatorName: (env.OPERATOR_NAME || '').trim(),
  // Shown publicly, so it never falls back to the owner's sign-in address.
  supportEmail: (env.SUPPORT_EMAIL || '').trim(),
  // Email alerts go through Resend (resend.com). Without a key the bell still works.
  resendApiKey: (env.RESEND_API_KEY || '').trim(),
  // Until a domain is verified in Resend, its test sender only delivers to the Resend account's own address.
  mailFrom: (env.MAIL_FROM || 'Cutroom <onboarding@resend.dev>').trim(),
  adminPassword: env.ADMIN_PASSWORD || '',
  sessionSecret: env.SESSION_SECRET || '',
  storageLimitGb: Number(env.STORAGE_LIMIT_GB || 500),
  // Adobe Fonts web project ID (fonts.adobe.com > Web Projects). Loads Neue Haas Grotesk Display
  // for every visitor; without it, devices that have the font installed use it and others fall back.
  adobeFontsKit: /^[a-z0-9]{5,16}$/i.test((env.ADOBE_FONTS_KIT || '').trim()) ? env.ADOBE_FONTS_KIT.trim().toLowerCase() : '',
  driveFolderName: env.DRIVE_FOLDER_NAME || 'Cutroom',
  // Browser uploads straight to Google (fast, no server bandwidth). Falls back to
  // relaying through this server automatically if the browser can't reach Google directly.
  directUploads: env.DIRECT_UPLOADS !== 'false',
  chunkSize: 8 * 1024 * 1024, // must be a multiple of 256 KiB for Drive
  // Overridable for tests only.
  googleApiBase: env.GOOGLE_API_BASE || 'https://www.googleapis.com',
  googleTokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
  googleAuthUrl: env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
  googleUserinfoUrl: env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo',
  resendApiUrl: env.RESEND_API_URL || 'https://api.resend.com',
};

config.secureCookies = config.publicUrl.startsWith('https://');

export function validateConfig() {
  const problems = [];
  if (!['drive', 'local'].includes(config.storage)) problems.push(`STORAGE must be "drive" or "local" (got "${config.storage}")`);
  if (config.storage === 'drive') {
    if (!config.googleClientId) problems.push('GOOGLE_CLIENT_ID is required for Google Drive storage');
    if (!config.googleClientSecret) problems.push('GOOGLE_CLIENT_SECRET is required for Google Drive storage');
    if (!config.ownerEmail) problems.push('OWNER_EMAIL is required: only this Google account can sign in as the owner');
  }
  if (!(config.storageLimitGb > 0)) problems.push('STORAGE_LIMIT_GB must be a positive number');
  return problems;
}
