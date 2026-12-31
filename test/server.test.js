import assert from 'node:assert/strict';
import test from 'node:test';

import { LabsClient } from '../src/labs-client.js';
import { createGateway } from '../src/server.js';
import {
  PNG_BYTES,
  TEST_API_KEY,
  TEST_COOKIE,
  WAV_BYTES,
  httpRequest,
  listenServer,
  startFakeLabs,
} from './helpers.js';

function fakeClient(options = {}) {
  const calls = [];
  const downloadAudioCalls = [];
  const transcribeCalls = [];
  return {
    calls,
    downloadAudioCalls,
    transcribeCalls,
    authenticated: () => true,
    async transcribe(parameters) {
      transcribeCalls.push(parameters);
      if (options.transcribeError) throw options.transcribeError;
      return {
        text: options.transcript ?? '你好，世界。',
        model: 'mai-transcribe-2-5',
        requestId: 'transcribe-offline-request',
        ...(options.segments ? { segments: options.segments } : {}),
      };
    },
    async generate(parameters) {
      calls.push(parameters);
      if (options.generateError) throw options.generateError;
      return {
        model: 'mai-image-2-7-flash',
        requestId: 'offline-request',
        images: options.images ?? [{ url: 'http://upstream.test/images/1.png' }],
      };
    },
    async generateVoice(parameters) {
      calls.push(parameters);
      if (options.generateVoiceError) throw options.generateVoiceError;
      return {
        model: 'mai-voice-2-1',
        requestId: 'voice-offline-request',
        audio: options.audio ?? [{ url: 'http://upstream.test/audio/a.mp3' }],
      };
    },
    async download(url) {
      return { bytes: PNG_BYTES, contentType: 'image/png', url };
    },
    async downloadAudio(url) {
      downloadAudioCalls.push(url);
      if (options.downloadAudioError) throw options.downloadAudioError;
      return options.downloadAudio ?? { bytes: WAV_BYTES, contentType: 'audio/wav' };
    },
  };
}

function clientWithoutVoiceSupport() {
  const fake = fakeClient();
  return {
    calls: fake.calls,
    authenticated: fake.authenticated,
    generate: fake.generate,
    download: fake.download,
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
    'labs-mai-voice-2.1',
    'labs-mai-transcribe-2.5',
  ]);
});

test('Gateway speaks text with default voice and returns b64_json audio', async (t) => {
  const client = fakeClient();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/speech', {
    input: 'hello offline voice',
    response_format: 'b64_json',
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.model, 'labs-mai-voice-2.1');
  assert.equal(response.json.voice, 'en-US-Harper');
  assert.equal(response.json.style, 'neutral');
  assert.equal(response.json.request_id, 'voice-offline-request');
  assert.equal(response.json.data.length, 1);
  assert.equal(response.json.data[0].format, 'wav');
  assert.equal(response.json.data[0].content_type, 'audio/wav');
  assert.equal(response.json.data[0].b64_json, WAV_BYTES.toString('base64'));
  assert.deepEqual(client.downloadAudioCalls, ['http://upstream.test/audio/a.mp3']);

  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].prompt, 'hello offline voice');
  assert.equal(client.calls[0].model, 'mai-voice-2-1');
  assert.equal(client.calls[0].voice, 'en-US-Harper');
  assert.equal(client.calls[0].style, 'neutral');
});

test('Gateway can return speech URLs without downloading audio', async (t) => {
  const client = fakeClient({
    audio: [
      { url: 'http://upstream.test/audio/a.mp3' },
      { url: 'http://upstream.test/audio/b.mp3' },
    ],
  });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/speech', {
    input: 'return links',
    model: 'labs-mai-voice-2.1',
    voice: 'zh-CN-Xiaoxiao',
    style: 'neutral',
    response_format: 'url',
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.voice, 'zh-CN-Xiaoxiao');
  assert.deepEqual(response.json.data, [
    { url: 'http://upstream.test/audio/a.mp3' },
    { url: 'http://upstream.test/audio/b.mp3' },
  ]);
  assert.deepEqual(client.downloadAudioCalls, []);
  assert.equal(client.calls[0].voice, 'zh-CN-Xiaoxiao');
});

test('Gateway reports missing voice support when the client has no voice methods', async (t) => {
  const client = clientWithoutVoiceSupport();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/speech', { input: 'no support' });
  assert.equal(response.status, 501);
  assert.equal(response.json.error.code, 'voice_support_unavailable');
});

test('Gateway transcribes JSON audio data URLs with fake client', async (t) => {
  const client = fakeClient({ segments: [{ text: '你好，世界。' }] });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
    file: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64'),
    file_name: 'sample.wav',
    diarize: true,
    hotwords: 'labs proxy',
    transcript_mode: 'clean',
    response_format: 'verbose_json',
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.text, '你好，世界。');
  assert.equal(response.json.model, 'labs-mai-transcribe-2.5');
  assert.equal(response.json.request_id, 'transcribe-offline-request');
  assert.deepEqual(response.json.segments, [{ text: '你好，世界。' }]);

  assert.equal(client.transcribeCalls.length, 1);
  const call = client.transcribeCalls[0];
  assert.equal(call.model, 'mai-transcribe-2-5');
  assert.equal(call.diarize, true);
  assert.equal(call.hotwords, 'labs proxy');
  assert.equal(call.transcriptMode, 'clean');
  assert.ok(call.audio.bytes.equals(WAV_BYTES));
  assert.equal(call.audio.mimeType, 'audio/wav');
  assert.equal(call.audio.fileName, 'sample.wav');
});

test('Gateway transcribes multipart uploads and returns plain text', async (t) => {
  const client = fakeClient({ transcript: 'plain text transcript' });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const boundary = '----labsTestBoundary';
  const body = Buffer.concat([
    Buffer.from('--' + boundary + '\r\ncontent-disposition: form-data; name="file"; filename="clip.wav"\r\ncontent-type: audio/wav\r\n\r\n'),
    WAV_BYTES,
    Buffer.from('\r\n--' + boundary + '\r\ncontent-disposition: form-data; name="response_format"\r\n\r\ntext\r\n--' + boundary + '--\r\n'),
  ]);
  const response = await httpRequest(gateway.origin + '/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + TEST_API_KEY, 'content-type': 'multipart/form-data; boundary=' + boundary },
    body,
  });

  assert.equal(response.status, 200);
  assert.equal(response.text, 'plain text transcript');
  assert.match(response.headers['content-type'], /^text\/plain/);
});

test('Gateway rejects invalid transcription parameters', async (t) => {
  const client = fakeClient();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const missingFile = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {});
  assert.equal(missingFile.status, 400);
  assert.equal(missingFile.json.error.code, 'invalid_audio');

  const wrongModel = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
    file: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64'),
    model: 'labs-mai-image-2.7',
  });
  assert.equal(wrongModel.status, 400);
  assert.equal(wrongModel.json.error.code, 'invalid_model');

  const badType = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
    file: 'data:audio/ogg;base64,' + PNG_BYTES.toString('base64'),
  });
  assert.equal(badType.status, 400);
  assert.equal(badType.json.error.code, 'invalid_audio_type');

  const badMode = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
    file: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64'),
    transcript_mode: 'srt',
  });
  assert.equal(badMode.status, 400);
  assert.equal(badMode.json.error.param, 'transcript_mode');

  assert.equal(client.transcribeCalls.length, 0);
});

test('Gateway accepts OpenAI whisper model aliases for transcription', async (t) => {
  const client = fakeClient();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  for (const model of ['whisper-1', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe']) {
    const response = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
      file: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64'),
      model,
      language: 'zh',
      temperature: 0,
    });
    assert.equal(response.status, 200, model);
    assert.equal(response.json.text, '你好，世界。');
    assert.equal(client.transcribeCalls.at(-1).model, 'mai-transcribe-2-5');
  }
});

test('Gateway reports missing transcribe support when the client has no transcribe method', async (t) => {
  const client = clientWithoutVoiceSupport();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
    file: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64'),
  });
  assert.equal(response.status, 501);
  assert.equal(response.json.error.code, 'transcribe_support_unavailable');
});

test('Gateway transcribes via LabsClient and parses transcript SSE', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"type":"text","delta":"你好，"}\r\ndata: {"type":"text","delta":"世界。","finish_reason":"stop"}\r\ndata: [DONE]\r\n');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/transcriptions', {
    file: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64'),
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.text, '你好，世界。');
  assert.equal(response.json.model, 'labs-mai-transcribe-2.5');

  const init = upstream.requests.find((item) => item.path.endsWith('/conversations.addAudioPromptAndInitResponse'));
  assert.equal(init.json[0].audioMimeType, 'audio/wav');
  assert.equal(init.json[0].audioBase64, WAV_BYTES.toString('base64'));

  const stream = upstream.requests.find((item) => item.path === '/api/chat/stream');
  assert.equal(stream.json.modelId, 'mai-transcribe-2-5');
  assert.equal(stream.json.isFirstMessage, true);
  assert.equal(stream.json.transcribeOptions, undefined);
});

test('Gateway rejects invalid speech parameters before upstream', async (t) => {
  const client = fakeClient();
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const missingInput = await gatewayRequest(gateway.origin, '/v1/audio/speech', { input: '   ' });
  assert.equal(missingInput.status, 400);
  assert.equal(missingInput.json.error.param, 'input');
  assert.equal(missingInput.json.error.code, 'missing_input');

  const invalidFormat = await gatewayRequest(gateway.origin, '/v1/audio/speech', {
    input: 'hello',
    response_format: 'aiff',
  });
  assert.equal(invalidFormat.status, 400);
  assert.equal(invalidFormat.json.error.param, 'response_format');

  const imageModel = await gatewayRequest(gateway.origin, '/v1/audio/speech', {
    input: 'hello',
    model: 'labs-mai-image-2.7',
  });
  assert.equal(imageModel.status, 400);
  assert.equal(imageModel.json.error.code, 'invalid_model');

  const invalidVoice = await gatewayRequest(gateway.origin, '/v1/audio/speech', {
    input: 'hello',
    voice: 'bad/voice',
  });
  assert.equal(invalidVoice.status, 400);
  assert.equal(invalidVoice.json.error.param, 'voice');

  assert.equal(client.calls.length, 0);
});

test('Gateway reaches Labs voice chat and tags the prompt as [voice_style]', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"audio":{"type":"audio/wav","content":"' + WAV_BYTES.toString('base64') + '"}}\r\ndata: [DONE]\r\n');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const gateway = await listenServer(t, createGateway({ client, apiKey: TEST_API_KEY }));

  const response = await gatewayRequest(gateway.origin, '/v1/audio/speech', {
    input: 'hello labs voice',
    voice: 'en-US-Harper',
    style: 'neutral',
    response_format: 'b64_json',
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.model, 'labs-mai-voice-2.1');
  assert.equal(response.json.data[0].format, 'wav');
  assert.equal(response.json.data[0].b64_json, WAV_BYTES.toString('base64'));

  const create = upstream.requests.find((item) => item.path === '/api/trpc/conversations.create');
  assert.equal(create.json[0].modelId, 'mai-voice-2-1');

  const init = upstream.requests.find((item) => item.path.endsWith('/conversations.addPromptAndInitResponse'));
  assert.equal(init.json[0].text, '[en-US-Harper_neutral] hello labs voice');
  assert.equal(init.json[0].modelId, 'mai-voice-2-1');
  assert.equal(init.json[0].lastMessageId, null);

  const stream = upstream.requests.find((item) => item.path === '/api/chat/stream');
  assert.equal(stream.json.modelId, 'mai-voice-2-1');
  assert.equal(stream.json.generateImage, false);
  assert.equal(stream.json.aspectRatio, undefined);
  assert.equal(upstream.requests.some((item) => item.path === '/api/share'), false);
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
