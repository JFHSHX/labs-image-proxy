import assert from 'node:assert/strict';
import test from 'node:test';

import { LabsClient } from '../src/labs-client.js';
import { createGateway } from '../src/server.js';
import {
  PNG_BYTES,
  TEST_API_KEY,
  TEST_COOKIE,
  httpRequest,
  listenServer,
  startFakeLabs,
} from './helpers.js';

function fakeClient(options = {}) {
  const calls = [];
  return {
    calls,
    authenticated: () => true,
    async generate(parameters) {
      calls.push(parameters);
      if (options.generateError) throw options.generateError;
      return {
        model: 'mai-image-2-7-flash',
        requestId: 'offline-request',
        images: options.images ?? [{ url: 'http://upstream.test/images/1.png' }],
      };
    },
    async download(url) {
      return { bytes: PNG_BYTES, contentType: 'image/png', url };
    },
  };
}

function gatewayRequest(origin, path, body, method = 'POST', headers = {}) {
  return httpRequest(origin + path, {
    method,
    headers: {
      authorization: 'Bearer ' + TEST_API_KEY,
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('Gateway exposes health without auth and protects the model list', async (t) => {
  const client = fakeClient();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const health = await httpRequest(gateway.origin + '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.session.cookie_configured, true);

  const unauthorized = await httpRequest(gateway.origin + '/v1/models');
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.json.error.code, 'invalid_api_key');
  assert.match(unauthorized.headers['www-authenticate'], /^Bearer/i);

  const authorized = await gatewayRequest(gateway.origin, '/v1/models', undefined, 'GET', {
    'content-type': 'application/json',
  });
  assert.equal(authorized.status, 200);
  assert.deepEqual(authorized.json.data.map((item) => item.id), [
    'labs-mai-image-2.7-flash',
    'labs-mai-image-2.7',
  ]);
});

test('Gateway maps parameters and slices upstream images by n', async (t) => {
  const client = fakeClient({
    images: [
      { url: 'http://upstream.test/images/1.png' },
      { url: 'http://upstream.test/images/2.png' },
      { url: 'http://upstream.test/images/3.png' },
      { url: 'http://upstream.test/images/4.png' },
    ],
  });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: 'draw test',
    model: 'mai-image-2.7-flash',
    n: 2,
    size: '1024x1024',
    response_format: 'url',
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.model, 'labs-mai-image-2.7-flash');
  assert.equal(Number.isInteger(response.json.created), true);
  assert.equal(response.json.request_id, 'offline-request');
  assert.deepEqual(response.json.data, [
    { url: 'http://upstream.test/images/1.png' },
    { url: 'http://upstream.test/images/2.png' },
  ]);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].model, 'mai-image-2-7-flash');
  assert.equal(client.calls[0].n, 2);
});

test('Gateway reaches Labs through share links and returns image URLs', async (t) => {
  const upstream = await startFakeLabs(t);
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: 'draw labs',
    model: 'labs-mai-image-2.7-flash',
    n: 1,
    size: 'auto',
    response_format: 'url',
  });

  assert.equal(response.status, 200);
  assert.equal(
    response.json.data[0].url,
    upstream.origin + '/api/shared-artifacts/share-0/1',
  );
  assert.equal(response.json.model, 'labs-mai-image-2.7-flash');

  const create = upstream.requests.find((item) => item.path === '/api/trpc/conversations.create');
  const init = upstream.requests.find(
    (item) => item.path.endsWith('/conversations.addPromptAndInitResponse'),
  );
  assert.equal(create.json[0].modelId, 'mai-image-2-7-flash');
  assert.equal(init.json[0].modelId, 'mai-image-2-7-flash');
});

test('Gateway downloads b64_json responses from Labs artifacts', async (t) => {
  const upstream = await startFakeLabs(t);
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: 'draw binary',
    response_format: 'b64_json',
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.data.length, 1);
  assert.equal(response.json.data[0].b64_json, PNG_BYTES.toString('base64'));
  assert.equal(response.json.data[0].url, undefined);
  assert.ok(upstream.requests.some((item) => item.path.startsWith('/api/shared-artifacts/')));
});

test('Gateway accepts JSON image edits with data URLs', async (t) => {
  const upstream = await startFakeLabs(t);
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/images/edits', {
    prompt: 'edit image',
    image: 'data:image/png;base64,' + PNG_BYTES.toString('base64'),
    n: 1,
    response_format: 'url',
  });

  assert.equal(response.status, 200);
  assert.equal(
    response.json.data[0].url,
    upstream.origin + '/api/shared-artifacts/share-0/1',
  );

  const init = upstream.requests.find(
    (item) => item.path.endsWith('/conversations.addImagePromptAndInitResponse'),
  );
  assert.equal(init.json[0].images[0].imageBase64, PNG_BYTES.toString('base64'));
  assert.equal(init.json[0].images[0].imageMimeType, 'image/png');
});

test('Gateway accepts multipart image edits and scalar fields', async (t) => {
  const upstream = await startFakeLabs(t);
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));
  const boundary = '----labs-image-proxy-test';

  const body = Buffer.concat([
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="prompt"\r\n\r\n'),
    Buffer.from('edit upload\r\n'),
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="image"; filename="one.png"\r\n'),
    Buffer.from('Content-Type: image/png\r\n\r\n'),
    PNG_BYTES,
    Buffer.from('\r\n'),
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="n"\r\n\r\n1\r\n'),
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="response_format"\r\n\r\nb64_json\r\n'),
    Buffer.from('--' + boundary + '--\r\n'),
  ]);

  const response = await httpRequest(gateway.origin + '/v1/images/edits', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + TEST_API_KEY,
      'content-type': 'multipart/form-data; boundary=' + boundary,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.data[0].b64_json, PNG_BYTES.toString('base64'));

  const init = upstream.requests.find(
    (item) => item.path.endsWith('/conversations.addImagePromptAndInitResponse'),
  );
  assert.equal(init.json[0].text, 'edit upload');
  assert.equal(init.json[0].images.length, 1);
  assert.equal(init.json[0].images[0].imageBase64, PNG_BYTES.toString('base64'));
});

test('Gateway passes through Labs auth and rate-limit errors', async (t) => {
  const upstream = await startFakeLabs(t, {
    create: ({ res }) => {
      res.writeHead(429, {
        'content-type': 'application/json',
        'retry-after': '7',
      });
      res.end(JSON.stringify({ error: 'slow down' }));
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: 'rate limited',
  });

  assert.equal(response.status, 429);
  assert.equal(response.headers['retry-after'], '7');
  assert.equal(response.json.error.code, 'rate_limited');
  assert.equal(response.json.error.type, 'rate_limit_error');
});

test('Gateway rejects invalid prompts and unknown models before upstream', async (t) => {
  const client = fakeClient();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const missingPrompt = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: '   ',
  });
  assert.equal(missingPrompt.status, 400);
  assert.equal(missingPrompt.json.error.param, 'prompt');
  assert.equal(missingPrompt.json.error.code, 'missing_prompt');

  const invalidN = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: 'ok',
    n: 5,
  });
  assert.equal(invalidN.status, 400);
  assert.equal(invalidN.json.error.param, 'n');

  const invalidModel = await gatewayRequest(gateway.origin, '/v1/images/generations', {
    prompt: 'ok',
    model: 'not-a-labs-model',
  });
  assert.equal(invalidModel.status, 400);
  assert.equal(invalidModel.json.error.code, 'invalid_model');

  assert.equal(client.calls.length, 0);
});
