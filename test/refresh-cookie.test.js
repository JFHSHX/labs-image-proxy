import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { TEST_COOKIE } from './helpers.js';

const SCRIPT = new URL('../scripts/refresh-cookie.js', import.meta.url).pathname;

function runCli(args, env, stdinText) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, ...env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    if (stdinText !== undefined) child.stdin.end(stdinText);
    else child.stdin.end();
  });
}

test('refresh-cookie CLI posts the extracted cookie to /session/refresh', async (t) => {
  const seen = [];
  const server = await import('node:http').then((http) => http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, path: req.url, headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        session: {
          state: 'alive',
          persists: true,
          applies: 3,
          lastAppliedSource: 'offline-cli',
          cookie: { count: 2, names: ['MSCC', 'AppServiceAuthSession'], length: 42 },
        },
      }));
    });
  }));
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.closeAllConnections() || server.close());
  const { port } = server.address();

  const dir = await mkdtemp(join(tmpdir(), 'labs-refresh-'));
  const exportFile = join(dir, 'Cookie.txt');
  await writeFile(exportFile, '# HTTP Cookie File\nMSCC=first; AppServiceAuthSession=offline-exported-cookie\n', 'utf8');

  const result = await runCli([exportFile], { LABS_PROXY_URL: 'http://127.0.0.1:' + port });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /cookie applied: MSCC,AppServiceAuthSession \(2 cookies, 42 chars\)/);
  assert.match(result.stdout, /session state: alive, applies: 3, source: offline-cli/);

  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].path, '/session/refresh');
  assert.equal(seen[0].headers['content-type'], 'application/json');
  const payload = JSON.parse(seen[0].body);
  assert.equal(payload.cookie, 'MSCC=first; AppServiceAuthSession=offline-exported-cookie');
  assert.equal(payload.source, 'file:' + exportFile);
});

test('refresh-cookie CLI reads --stdin and reports failures', async (t) => {
  const seen = [];
  const server = await import('node:http').then((http) => http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ path: req.url, body, authorization: req.headers.authorization });
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'offline failure' }));
    });
  }));
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.closeAllConnections() || server.close());
  const { port } = server.address();

  const bad = await runCli(['--stdin'], { LABS_PROXY_URL: 'http://127.0.0.1:' + port, PROXY_API_KEY: 'offline-key' }, 'no cookie here\n');
  assert.notEqual(bad.code, 0);
  assert.match(bad.stderr, /refresh-cookie failed: no cookie line found/);
  assert.equal(seen.length, 0);

  const rejected = await runCli(['--stdin'], { LABS_PROXY_URL: 'http://127.0.0.1:' + port, PROXY_API_KEY: 'offline-key' }, TEST_COOKIE + '\n');
  assert.notEqual(rejected.code, 0);
  assert.match(rejected.stderr, /refresh-cookie failed: gateway returned HTTP 500/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, '/session/refresh');
  assert.equal(seen[0].authorization, 'Bearer offline-key');
  assert.deepEqual(JSON.parse(seen[0].body), { cookie: TEST_COOKIE, source: 'stdin' });
});

test('refresh-cookie CLI rejects unknown arguments', async () => {
  const result = await runCli([], {});
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /usage: node scripts\/refresh-cookie\.js/);
});
