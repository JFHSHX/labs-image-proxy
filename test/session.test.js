import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  SessionStore,
  cookieMetadata,
  extractCookieFromExport,
  formatCookieJar,
  isClearingCookie,
  parseCookieJar,
  parseEnvValue,
  readTextFile,
  sameCookie,
  upsertEnvValue,
  writeEnvValue,
} from '../src/session.js';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'labs-session-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fakeClient(cookie = 'MSCC=1; AppServiceAuthSession=abc') {
  return {
    cookie,
    jar: parseCookieJar(cookie),
    authenticated() { return this.cookie.length > 0; },
    setCookie(value) { this.cookie = value; this.jar = parseCookieJar(value); return value; },
  };
}

test('session helpers parse, format and compare cookie jars', () => {
  const jar = parseCookieJar(' MSCC = 1 ; AppServiceAuthSession=abc ; broken');
  assert.equal(jar.get('MSCC'), '1');
  assert.equal(jar.get('AppServiceAuthSession'), 'abc');
  assert.equal(jar.size, 2);
  assert.equal(
    formatCookieJar(jar),
    'MSCC=1; AppServiceAuthSession=abc',
  );

  const metadata = cookieMetadata('MSCC=1; AppServiceAuthSession=abc');
  assert.deepEqual(metadata, {
    count: 2,
    names: ['MSCC', 'AppServiceAuthSession'],
    length: 'MSCC=1; AppServiceAuthSession=abc'.length,
  });
  assert.deepEqual(cookieMetadata(''), { count: 0, names: [], length: 0 });

  assert.equal(sameCookie('MSCC=1; AppServiceAuthSession=abc', ' AppServiceAuthSession=abc ; MSCC=1 '), true);
  assert.equal(sameCookie('MSCC=1; AppServiceAuthSession=abc', 'MSCC=1; AppServiceAuthSession=abcd'), false);
  assert.equal(sameCookie('', 'MSCC=1'), false);
});

test('session helpers detect Easy Auth logout cookies', () => {
  assert.equal(isClearingCookie('AppServiceAuthSession=deleted; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT'), true);
  assert.equal(isClearingCookie('AppServiceAuthSession=deleted'), true);
  assert.equal(isClearingCookie('MSCC=1; path=/'), false);
  assert.equal(isClearingCookie('AppServiceAuthSession=live; path=/; expires=Tue, 01 Jan 2030 00:00:00 GMT'), false);
});

test('session helpers read and upsert env values atomically', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, '.env');

  const updated = upsertEnvValue('PORT=8789\nLABS_BASE_URL=https://labs.microsoft.ai\n', 'LABS_COOKIE', 'MSCC=1; AppServiceAuthSession=abc');
  assert.ok(updated.includes('PORT=8789'));
  assert.ok(updated.includes('LABS_COOKIE=\'MSCC=1; AppServiceAuthSession=abc\''));
  assert.equal(parseEnvValue(updated, 'LABS_COOKIE'), 'MSCC=1; AppServiceAuthSession=abc');
  assert.equal(parseEnvValue(updated, 'PORT'), '8789');
  assert.equal(parseEnvValue(updated, 'MISSING'), undefined);

  // unquoted values are rewritten as quoted single-line values
  const plain = upsertEnvValue('LABS_COOKIE=old\n', 'LABS_COOKIE', 'MSCC=2; AppServiceAuthSession=def');
  assert.equal(parseEnvValue(plain, 'LABS_COOKIE'), 'MSCC=2; AppServiceAuthSession=def');

  const mode = await writeEnvValue(file, 'LABS_COOKIE', 'MSCC=1; AppServiceAuthSession=abc');
  assert.equal(mode.changed, true);
  assert.equal(mode.file, file);
  const text = await readFile(file, 'utf8');
  assert.equal(parseEnvValue(text, 'LABS_COOKIE'), 'MSCC=1; AppServiceAuthSession=abc');
  assert.equal((await stat(file)).mode & 0o777, 0o600);

  // rewriting the same value changes nothing on disk
  const second = await writeEnvValue(file, 'LABS_COOKIE', 'MSCC=1; AppServiceAuthSession=abc');
  assert.equal(second.changed, false);
  const third = await writeEnvValue(file, 'LABS_COOKIE', 'MSCC=9; AppServiceAuthSession=xyz');
  assert.equal(third.changed, true);
  assert.equal(parseEnvValue(await readFile(file, 'utf8'), 'LABS_COOKIE'), 'MSCC=9; AppServiceAuthSession=xyz');

  assert.equal(await readTextFile(file), await readFile(file, 'utf8'));
  assert.equal(await readTextFile(join(dir, 'missing.env')), null);
});

test('extractCookieFromExport prefers the session cookie line', () => {
  const text = [
    '# Netscape HTTP Cookie File',
    'cookie',
    'MSCC=2; AppServiceAuthSession=live-token',
  ].join('\n');
  assert.equal(extractCookieFromExport(text), 'MSCC=2; AppServiceAuthSession=live-token');

  // a header-only export yields nothing
  assert.equal(extractCookieFromExport('cookie\n'), null);
  assert.equal(extractCookieFromExport(''), null);
});

test('SessionStore applies a runtime cookie and persists it to the env file', async (t) => {
  const dir = await tempDir(t);
  const envFile = join(dir, '.env');
  await writeFile(envFile, 'LABS_COOKIE=old\n', 'utf8');
  const client = fakeClient('MSCC=1; AppServiceAuthSession=old');
  const events = [];
  const session = new SessionStore({
    client,
    envFile,
    cookieSources: [],
    log: (entry) => events.push(entry),
  });

  const result = session.applyCookie('MSCC=2; AppServiceAuthSession=fresh', { source: 'test' });
  assert.deepEqual(result.cookie.names, ['MSCC', 'AppServiceAuthSession']);
  assert.equal(result.persisted, true);
  assert.equal(client.cookie, 'MSCC=2; AppServiceAuthSession=fresh');
  assert.equal(parseEnvValue(await readFile(envFile, 'utf8'), 'LABS_COOKIE'), 'MSCC=2; AppServiceAuthSession=fresh');
  assert.equal(events.at(-1).event, 'cookie-applied');
  assert.equal(events.at(-1).source, 'test');

  assert.throws(() => session.applyCookie(''), TypeError);
  assert.throws(() => session.applyCookie('MSCC=1\nAppServiceAuthSession=abc'), TypeError);
});

test('SessionStore reports a client that cannot change cookies at runtime', () => {
  const session = new SessionStore({ client: { authenticated: () => true }, cookieSources: [] });
  try {
    session.applyCookie('MSCC=1; AppServiceAuthSession=abc');
    assert.fail('applyCookie should have thrown');
  } catch (error) {
    assert.equal(error.code, 'session_client_unsupported');
  }
});

test('SessionStore reloads the env file only when the cookie changed', async (t) => {
  const dir = await tempDir(t);
  const envFile = join(dir, '.env');
  const client = fakeClient('MSCC=1; AppServiceAuthSession=old');
  const session = new SessionStore({ client, envFile, cookieSources: [], pollSeconds: 0, keepAliveMinutes: 0 });

  await writeFile(envFile, 'OTHER=1\n', 'utf8');
  let changed = session.reloadEnv();
  assert.equal(changed.changed, false);
  assert.equal(changed.reason, 'LABS_COOKIE is not set');

  await writeFile(envFile, "LABS_COOKIE='MSCC=2; AppServiceAuthSession=new'\n", 'utf8');
  changed = session.reloadEnv();
  assert.equal(changed.changed, true);
  assert.equal(client.cookie, 'MSCC=2; AppServiceAuthSession=new');

  changed = session.reloadEnv();
  assert.equal(changed.changed, false);
  assert.equal(changed.reason, 'cookie is unchanged');
});

test('SessionStore adopts a new cookie from a watched export file', async (t) => {
  const dir = await tempDir(t);
  const source = join(dir, 'Cookie.txt');
  await writeFile(source, 'cookie\nMSCC=9; AppServiceAuthSession=from-file\n', 'utf8');
  const client = fakeClient('MSCC=1; AppServiceAuthSession=old');
  const events = [];
  const session = new SessionStore({
    client,
    envFile: join(dir, '.env'),
    cookieSources: [source],
    log: (entry) => events.push(entry),
  });

  await session.pollSourcesOnce();
  assert.equal(client.cookie, 'MSCC=9; AppServiceAuthSession=from-file');
  assert.equal(parseEnvValue(await readFile(join(dir, '.env'), 'utf8'), 'LABS_COOKIE'), 'MSCC=9; AppServiceAuthSession=from-file');

  // an unchanged file is ignored
  await session.pollSourcesOnce();
  assert.equal(events.filter((entry) => entry.event === 'cookie-applied').length, 1);
});

test('SessionStore probes upstream, slides a live session and rolls back a logout', async (t) => {
  const dir = await tempDir(t);
  const envFile = join(dir, '.env');
  // A probe stands in for LabsClient.request(): a live session renews the
  // jar through captureCookies, a dead one clears it through Set-Cookie.
  const responses = [
    { alive: true, apply: (target) => target.setCookie('MSCC=1; AppServiceAuthSession=refreshed') },
    {
      alive: false,
      apply: (target) => target.setCookie('MSCC=1; AppServiceAuthSession=deleted'),
      setCookie: ['AppServiceAuthSession=deleted; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT'],
    },
    { alive: null },
  ];
  const client = fakeClient('MSCC=1; AppServiceAuthSession=live');
  const session = new SessionStore({ client, envFile, cookieSources: [] });
  let index = 0;
  session.probe = async (target) => {
    const response = responses[Math.min(index++, responses.length - 1)];
    if (response.apply) response.apply(target);
    return response;
  };

  let snapshot = await session.probeOnce();
  assert.equal(snapshot.state, 'alive');
  assert.equal(client.cookie, 'MSCC=1; AppServiceAuthSession=refreshed');
  assert.equal(parseEnvValue(await readFile(envFile, 'utf8'), 'LABS_COOKIE'), 'MSCC=1; AppServiceAuthSession=refreshed');

  snapshot = await session.probeOnce();
  assert.equal(snapshot.state, 'expired');
  // a clearing Set-Cookie never reaches the jar or the env file
  assert.equal(client.cookie, 'MSCC=1; AppServiceAuthSession=refreshed');
  assert.equal(parseEnvValue(await readFile(envFile, 'utf8'), 'LABS_COOKIE'), 'MSCC=1; AppServiceAuthSession=refreshed');

  snapshot = await session.probeOnce();
  assert.equal(snapshot.state, 'unknown');
  assert.equal(snapshot.applies, 0);
});

test('SessionStore defaults to the /.auth/me probe endpoint', () => {
  const session = new SessionStore({ client: fakeClient(), cookieSources: [] });
  assert.deepEqual(session.keepAliveEndpoints, ['/.auth/me']);
});

test('SessionStore reports an unconfigured client without probing', async () => {
  const session = new SessionStore({ client: fakeClient(''), cookieSources: [] });
  const snapshot = await session.probeOnce();
  assert.equal(snapshot.state, 'unconfigured');
  assert.equal(snapshot.configured, false);
  assert.equal(snapshot.cookie.count, 0);
});

test('SessionStore start runs the first pass and stop clears timers', async (t) => {
  const dir = await tempDir(t);
  const source = join(dir, 'Cookie.txt');
  await writeFile(source, 'MSCC=7; AppServiceAuthSession=startup\n', 'utf8');
  const client = fakeClient('MSCC=1; AppServiceAuthSession=old');
  let probes = 0;
  const session = new SessionStore({
    client,
    envFile: join(dir, '.env'),
    cookieSources: [source],
    keepAliveMinutes: 1,
    pollSeconds: 15,
    probe: async () => { probes += 1; return { status: 200, alive: true }; },
  });

  session.start();
  // both timers must be tracked so stop() can really clear them
  assert.equal(session.timers.length, 2);
  assert.equal(client.cookie, 'MSCC=7; AppServiceAuthSession=startup');
  // an adopted cookie probes itself instead of waiting for the keep-alive tick
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(probes, 1);
  assert.equal(session.snapshot().applies, 1);

  session.stop();
  assert.equal(session.timers.length, 0);
});

test('SessionStore re-probes right after adopting an exported cookie', async (t) => {
  const dir = await tempDir(t);
  const source = join(dir, 'Cookie.txt');
  await writeFile(source, 'MSCC=7; AppServiceAuthSession=startup\n', 'utf8');
  const client = fakeClient('MSCC=1; AppServiceAuthSession=old');
  let probes = 0;
  const session = new SessionStore({
    client,
    envFile: join(dir, '.env'),
    cookieSources: [source],
    keepAliveMinutes: 0,
    probe: async () => { probes += 1; return { status: 200, alive: true }; },
  });

  const adopted = await session.pollSourcesOnce();
  assert.equal(adopted, true);
  assert.equal(probes, 0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(probes, 1);
  assert.equal(session.snapshot().state, 'alive');
  assert.equal(session.snapshot().applies, 1);

  // an unchanged export neither re-applies nor re-probes
  const again = await session.pollSourcesOnce();
  assert.equal(again, false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(probes, 1);
  assert.equal(session.snapshot().applies, 1);
});
