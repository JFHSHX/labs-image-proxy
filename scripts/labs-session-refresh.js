#!/usr/bin/env node
/**
 * labs-session-refresh.js — automatic silent-SSO cookie refresh.
 * Uses the real-login profile (~/.labs-vnc-profile, seeded by vnc-login.js).
 * Drops the app session, triggers the OAuth flow, captures the fresh
 * AppServiceAuthSession via context cookies AND network capture (/.auth/me +
 * Set-Cookie), verifies it against /.auth/me, and writes it to the gateway's
 * cookie source file for auto-adoption. No screenshots, no password handling.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../..');
const PROFILE = path.join(os.homedir(), '.labs-vnc-profile');
const ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
  '--disable-blink-features=AutomationControlled', '--use-gl=swiftshader'];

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

if (!fs.existsSync(PROFILE)) {
  console.error('[refresh] profile missing; run scripts/vnc-login.js once first');
  process.exit(2);
}
const cookieTarget = resolveCookieTarget();

const ctx = await chromium.launchPersistentContext(PROFILE, { headless: true, executablePath: resolveChromium(), args: ARGS });
const page = ctx.pages()[0] || await ctx.newPage();

// Network capture (/.auth/me status + Set-Cookie)
let meStatus = null;
let netCookie = null;
page.on('response', (res) => {
  try {
    if (res.url().includes('/.auth/me')) meStatus = res.status();
    const sc = res.headers()['set-cookie'] || '';
    const m = sc.match(/AppServiceAuthSession=([^;]+)/);
    if (m) netCookie = m[1];
  } catch {}
});

// Force re-auth: drop the (expired) app session, then trigger silent SSO
await ctx.clearCookies({ name: 'AppServiceAuthSession' });
console.log('[refresh] triggering silent SSO...');
try { await page.goto('https://labs.microsoft.ai/.auth/login/aad?post_login_redirect_url=/', { waitUntil: 'domcontentloaded', timeout: 45000 }); }
catch (e) { console.log('[refresh] goto:', e.message.slice(0, 50)); }

// Poll for the fresh session cookie
let auth = null;
const deadline = Date.now() + 45000;
while (Date.now() < deadline) {
  const cookies = await ctx.cookies();
  auth = cookies.find((c) => c.name === 'AppServiceAuthSession' && c.domain.includes('microsoft.ai'));
  if (auth) break;
  await new Promise((r) => setTimeout(r, 2000));
}

if (!auth) {
  console.log('[refresh] FAILED: no AppServiceAuthSession after silent SSO');
  console.log('[refresh] final url: ' + page.url().slice(0, 90) + ' | /.auth/me: ' + meStatus);
  await ctx.close();
  process.exit(1);
}

// Verify via /.auth/me with the fresh cookie
let verify = 'n/a';
try {
  const r = await page.goto('https://labs.microsoft.ai/.auth/me', { waitUntil: 'domcontentloaded', timeout: 20000 });
  verify = r ? r.status() : 'n/a';
} catch {}

const cookies = await ctx.cookies();
const labs = cookies.filter((c) => c.domain.includes('microsoft.ai') && (c.name === 'AppServiceAuthSession' || c.name === 'MSCC'));
const header = labs.map((c) => c.name + '=' + c.value).join('; ');
fs.writeFileSync(cookieTarget, header, { mode: 0o600 });

console.log('[refresh] SUCCESS: ' + labs.map((c) => c.name).join(',') + ' (len ' + header.length + ')');
console.log('[refresh] capture -> context cookie: yes | network Set-Cookie: ' + (netCookie ? 'yes' : 'no') + ' | /.auth/me: ' + meStatus + ' | verify: ' + verify);
console.log('[refresh] saved to ' + cookieTarget);
await ctx.close();
