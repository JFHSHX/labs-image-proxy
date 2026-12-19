#!/usr/bin/env node
// Accept the MAI Labs biometric consent notice for audio uploads/recordings.
//
// The web UI shows a consent dialog before the first audio upload and, when
// you click "Continue", records the acceptance with:
//   POST /api/biometric-consent {"kind":"audio-upload"}
// This script performs exactly the same request using your LABS_COOKIE, so
// /v1/audio/transcriptions works without opening a browser.
//
// Usage:
//   node scripts/accept-audio-consent.js            # audio-upload + audio-record
//   node scripts/accept-audio-consent.js audio-upload
//
// This is a one-time, per-account action. It only records your acceptance of
// the notice; it does not upload or process any audio.

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFile = resolve(process.env.LABS_ENV_FILE || '.env');
let cookie = (process.env.LABS_COOKIE || '').trim();
if (!cookie && existsSync(envFile)) {
  const match = readFileSync(envFile, 'utf8').match(/^LABS_COOKIE=(.*)$/m);
  cookie = (match ? match[1] : '').trim().replace(/^['"]|['"]$/g, '');
}
if (!cookie) {
  console.error('No LABS_COOKIE found (environment or ' + envFile + ').');
  console.error('Export your cookie first: node scripts/refresh-cookie.js <cookie-file>');
  process.exit(1);
}

const baseURL = (process.env.LABS_BASE_URL || 'https://labs.microsoft.ai').replace(/\/+$/, '');

// The web app sends a W3C traceparent header on every mutating API call;
// without it the consent POST is rejected with 403.
function hex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}
const traceId = hex(16);
function traceparent() {
  return '00-' + traceId + '-' + hex(8) + '-01';
}

const headers = {
  cookie,
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'application/json',
  origin: baseURL,
  referer: baseURL + '/',
  traceparent: traceparent(),
};

const known = new Set(['audio-upload', 'audio-record', 'image-upload']);
const kinds = process.argv.slice(2).filter((a) => known.has(a));
if (process.argv.slice(2).length > 0 && kinds.length === 0) {
  console.error('Unknown kind(s): ' + process.argv.slice(2).join(', ') + '. Known: ' + [...known].join(', '));
  process.exit(1);
}
const targets = kinds.length > 0 ? kinds : ['audio-upload', 'audio-record'];

let failed = false;
for (const kind of targets) {
  try {
    const statusRes = await fetch(baseURL + '/api/biometric-consent?kind=' + encodeURIComponent(kind), { headers });
    const status = statusRes.ok ? await statusRes.json() : null;
    const jurisdiction = status && status.jurisdiction ? ' (jurisdiction ' + status.jurisdiction + ')' : '';
    if (status && status.needed === false) {
      console.log(kind + ': already accepted' + jurisdiction);
      continue;
    }
    const res = await fetch(baseURL + '/api/biometric-consent', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', traceparent: traceparent() },
      body: JSON.stringify({ kind }),
    });
    if (res.ok) {
      console.log(kind + ': consent accepted' + jurisdiction);
    } else {
      failed = true;
      const body = (await res.text()).slice(0, 200);
      console.error(kind + ': POST failed with HTTP ' + res.status + ' ' + body);
    }
  } catch (error) {
    failed = true;
    console.error(kind + ': ' + error.message);
  }
}

if (failed) {
  console.error('');
  console.error('Consent was NOT fully accepted. Open https://labs.microsoft.ai in a browser,');
  console.error('upload any audio file once, and accept the biometric notice in the dialog.');
  process.exit(1);
}
console.log('');
console.log('Done. /v1/audio/transcriptions and the labs_transcribe MCP tool can now run with this cookie.');
