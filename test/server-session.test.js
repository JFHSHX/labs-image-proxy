import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { LabsClient } from '../src/labs-client.js';
import { SessionStore } from '../src/session.js';
import { createGateway } from '../src/server.js';
import { httpRequest, listenServer, TEST_API_KEY } from './helpers.js';

function clientFixture(cookie) {
  return new LabsClient({ cookie, baseURL: 'http://127.0.0.1:1', timeout: 1000 });
}

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'labs-gateway-session-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function authHeaders() {
  return { authorization: 'Bearer ' + TEST_API_KEY };
}

test('gateway healthz exposes the session snapshot', async (t) => {
  const dir = await tempDir(t);
  const envFile = join(dir, '.env');
  const client = clientFixture('MSCC=1; AppServiceAuthSession=live');
  const session = new SessionStore({
    client,
    envFile,
    cookieSources: [],
    keepAliveMinutes: 0,
    pollSeconds: 0,
  });
  session.state.state = 'alive';
  session.state.lastCheckedAt = 1700000000000;
  const server = createGateway({ client, apiKey: TEST_API_KEY, session });
  const { origin } = await listenServer(t, server);

  const health = await httpRequest(origin + '/healthz', { method: 'GET' });
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.session.cookie_configured, true);
  assert.equal(health.json.session.state, 'alive');
  assert.equal(health.json.session.lastCheckedAt, 1700000000000);
  assert.deepEqual(health.json.session.cookie.names, ['MSCC', 'AppServiceAuthSession']);
  assert.equal(health.json.session.cookie_configured, true);

  const detail = await httpRequest(origin + '/session', { headers: authHeaders() });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.session.state, 'alive');
  assert.equal(detail.json.session.cookie.count, 2);
});

test('gateway /session/refresh applies a new cookie without a restart', async (t) => {
  const dir = await tempDir(t);
  const envFile = join(dir, '.env');
  const client = clientFixture('MSCC=1; AppServiceAuthSession=expired');
  const session = new SessionStore({
    client,
    envFile,
    cookieSources: [],
    keepAliveMinutes: 0,
    probe: async () => ({ alive: true, endpoint: '/offline' }),
  });
  const server = createGateway({ client, apiKey: TEST_API_KEY, session });
  const { origin } = await listenServer(t, server);

  const wrongMethod = await httpRequest(origin + '/session/refresh', {
    method: 'GET',
    headers: authHeaders(),
  });
  assert.equal(wrongMethod.status, 405);

  const empty = await httpRequest(origin + '/session/refresh', {
    method: 'POST',
    headers: { ...authHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ cookie: '   ' }),
  });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error.code, 'invalid_parameter');

  const applied = await httpRequest(origin + '/session/refresh', {
    method: 'POST',
    headers: { ...authHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ cookie: 'MSCC=2; AppServiceAuthSession=fresh', source: 'offline-test' }),
  });
  assert.equal(applied.status, 200);
  // the route re-probes the new cookie before answering
  assert.equal(applied.json.session.state, 'alive');
  assert.equal(applied.json.session.applies, 1);
  assert.equal(applied.json.session.lastAppliedSource, 'offline-test');
  assert.deepEqual(applied.json.applied.cookie.names, ['MSCC', 'AppServiceAuthSession']);
  assert.deepEqual(applied.json.cookie.names, ['MSCC', 'AppServiceAuthSession']);
  assert.equal(client.cookie, 'MSCC=2; AppServiceAuthSession=fresh');
  assert.match(client.cookieHeader(), /^MSCC=2; AppServiceAuthSession=fresh$/);
});

test('gateway rejects /session routes without the API key', async (t) => {
  const dir = await tempDir(t);
  const client = clientFixture('MSCC=1; AppServiceAuthSession=live');
  const session = new SessionStore({ client, envFile: join(dir, '.env'), cookieSources: [], keepAliveMinutes: 0 });
  const server = createGateway({ client, apiKey: TEST_API_KEY, session });
  const { origin } = await listenServer(t, server);

  const detail = await httpRequest(origin + '/session', { method: 'GET' });
  assert.equal(detail.status, 401);
});

test('gateway without a session store reports 501 on /session routes', async (t) => {
  const client = clientFixture('MSCC=1; AppServiceAuthSession=live');
  const server = createGateway({ client, apiKey: TEST_API_KEY });
  const { origin } = await listenServer(t, server);

  const detail = await httpRequest(origin + '/session', { headers: authHeaders() });
  assert.equal(detail.status, 501);
  assert.equal(detail.json.error.code, 'session_unavailable');

  const refresh = await httpRequest(origin + '/session/refresh', {
    method: 'POST',
    headers: { ...authHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ cookie: 'MSCC=2; AppServiceAuthSession=fresh' }),
  });
  assert.equal(refresh.status, 501);
});

test('gateway healthz still works without a session store', async (t) => {
  const client = clientFixture('');
  const server = createGateway({ client, apiKey: '' });
  const { origin } = await listenServer(t, server);

  const health = await httpRequest(origin + '/healthz', { method: 'GET' });
  assert.equal(health.status, 200);
  assert.equal(health.json.session.cookie_configured, false);
});
