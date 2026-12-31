#!/usr/bin/env node
/** VNC headed login: opens the Microsoft login in a headed browser on a virtual
 *  display, waits for the user to sign in (password/2FA are typed by the user —
 *  never logged, never screenshotted), captures AppServiceAuthSession and writes
 *  it to the gateway's cookie source file.
 *
 *  One-time setup to seed ~/.labs-vnc-profile:
 *    - a virtual display + VNC server (e.g. Xvfb :99 + x11vnc -display :99 -localhost)
 *    - a VNC client on your device (e.g. AVNC)
 *    - npx playwright install chromium   (or set LABS_CHROMIUM_PATH)
 *  Run: node scripts/vnc-login.js   then connect your VNC client to the display.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../..');
const PROFILE = path.join(os.homedir(), '.labs-vnc-profile');
const ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
  '--disable-blink-features=AutomationControlled', '--use-gl=swiftshader',
  '--window-size=1280,800', '--window-position=0,0'];

function resolveChromium() {
  if (process.env.LABS_CHROMIUM_PATH) return process.env.LABS_CHROMIUM_PATH;
  try {
    const p = chromium.executablePath();
    if (p && fs.existsSync(p)) return p;
  } catch {}
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    const dirs = fs.readdirSync(cache)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const d of dirs) {
      for (const sub of ['chrome-linux-arm64', 'chrome-linux']) {
        const bin = path.join(cache, d, sub, 'chrome');
        if (fs.existsSync(bin)) return bin;
      }
    }
  } catch {}
  throw new Error('Chromium not found. Run "npx playwright install chromium" or set LABS_CHROMIUM_PATH.');
}

function resolveCookieTarget() {
  if (process.env.LABS_COOKIE_OUT) return process.env.LABS_COOKIE_OUT;
  let sources = process.env.LABS_COOKIE_SOURCES;
  if (!sources) {
    try {
      const m = /^LABS_COOKIE_SOURCES=(.*)$/m.exec(fs.readFileSync(path.join(repoRoot, '.env'), 'utf8'));
      if (m) sources = m[1];
    } catch {}
  }
  const first = String(sources ?? '').split(/[;,\n]/)
    .map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)[0];
  if (!first) return path.join(repoRoot, 'Cookie.txt');
  return path.isAbsolute(first) ? first : path.join(repoRoot, first);
}

process.env.DISPLAY = process.env.DISPLAY || ':99';
const cookieTarget = resolveCookieTarget();
fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true, mode: 0o700 });

const ctx = await chromium.launchPersistentContext(PROFILE, { headless: false, executablePath: resolveChromium(), args: ARGS });
const page = ctx.pages()[0] || await ctx.newPage();
console.log('[vnc] browser up, navigating to login...');

try { await page.goto('https://labs.microsoft.ai/.auth/login/aad?post_login_redirect_url=/', { waitUntil: 'domcontentloaded', timeout: 45000 }); }
catch (e) { console.log('[vnc] goto note:', e.message.slice(0, 60)); }

// Poll for the session cookie. Never screenshot, never log field values.
const deadline = Date.now() + 6 * 60 * 1000;
let lastTitle = '';
let found = null;
while (Date.now() < deadline) {
  const cookies = await ctx.cookies();
  const auth = cookies.find((c) => c.name === 'AppServiceAuthSession' && c.domain.includes('microsoft.ai'));
  if (auth) { found = auth; break; }
  try { const t = await page.title(); if (t !== lastTitle) { lastTitle = t; console.log('[vnc] page:', t.slice(0, 50), '| url:', page.url().slice(0, 60)); } } catch {}
  await new Promise((r) => setTimeout(r, 3000));
}

if (found) {
  const cookies = await ctx.cookies();
  const labs = cookies.filter((c) => c.domain.includes('microsoft.ai') && (c.name === 'AppServiceAuthSession' || c.name === 'MSCC'));
  const header = labs.map((c) => c.name + '=' + c.value).join('; ');
  fs.writeFileSync(cookieTarget, header, { mode: 0o600 });
  console.log('[vnc] SUCCESS captured: ' + labs.map((c) => c.name).join(',') + ' (len ' + header.length + ')');
  console.log('[vnc] saved to ' + cookieTarget);
} else {
  console.log('[vnc] TIMEOUT: no AppServiceAuthSession after 6 min');
  try { console.log('[vnc] final url:', page.url().slice(0, 90), '| title:', await page.title()); } catch {}
}

await ctx.close();
console.log('[vnc] browser closed');
