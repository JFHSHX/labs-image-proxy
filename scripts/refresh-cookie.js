#!/usr/bin/env node
/**
 * Push a freshly exported Labs cookie into a running gateway so the login
 * refresh never needs a restart or an editor.
 *
 *   node scripts/refresh-cookie.js Cookie.txt
 *   cat Cookie.txt | node scripts/refresh-cookie.js --stdin
 *
 * Env: LABS_PROXY_URL (default http://127.0.0.1:8789), PROXY_API_KEY.
 */
import { readFile } from 'node:fs/promises';

import { extractCookieFromExport } from '../src/session.js';

function parseArguments(argv) {
  const stdin = argv.includes('--stdin');
  const positional = argv.filter((value) => !value.startsWith('--'));
  if (stdin && positional.length > 0) throw new Error('--stdin takes no file argument');
  if (!stdin && positional.length !== 1) {
    throw new Error('usage: node scripts/refresh-cookie.js <cookie-export-file>|--stdin');
  }
  return { stdin, file: positional[0] };
}

async function readCookieText({ stdin, file }) {
  if (stdin) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  }
  return readFile(file, 'utf8');
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const text = await readCookieText(options);
  const cookie = extractCookieFromExport(text) ?? '';
  if (!cookie) throw new Error('no cookie line found in the export');

  const base = (process.env.LABS_PROXY_URL ?? 'http://127.0.0.1:8789').replace(/\/+$/, '');
  const headers = { 'content-type': 'application/json' };
  if (process.env.PROXY_API_KEY) headers.authorization = 'Bearer ' + process.env.PROXY_API_KEY;

  const response = await fetch(base + '/session/refresh', {
    method: 'POST',
    headers,
    body: JSON.stringify({ cookie, source: options.stdin ? 'stdin' : 'file:' + options.file }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error('gateway returned HTTP ' + response.status + ': ' + JSON.stringify(payload?.error ?? payload));
  }
  const snapshot = payload?.session ?? {};
  const names = (snapshot.cookie?.names ?? []).join(',');
  console.log('cookie applied: ' + names + ' (' + snapshot.cookie?.count + ' cookies, ' + snapshot.cookie?.length + ' chars)');
  console.log('session state: ' + snapshot.state + ', applies: ' + snapshot.applies + ', source: ' + snapshot.lastAppliedSource);
}

main().catch((error) => {
  console.error('refresh-cookie failed: ' + (error?.message ?? error));
  process.exitCode = 1;
});
