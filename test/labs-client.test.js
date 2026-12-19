import assert from 'node:assert/strict';
import test from 'node:test';

import { LabsClient, LabsError } from '../src/labs-client.js';
import { PNG_BYTES, TEST_COOKIE, WAV_BYTES, sendJson, startFakeLabs, trpcData } from './helpers.js';

test('LabsClient creates a conversation, streams and returns shared artifacts', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: async ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"images":[{"image_url":{"url":"/api/artifacts/private/a.png"}}]}\r\n');
      setTimeout(() => {
        res.write('data: {"images":[{"image_url":{"url":"/api/artifacts/private/a.png"}},{"image_url":"/api/artifacts/private/b.png"}]}\r\ndata: [DONE]\r\n');
        res.end();
      }, 10).unref?.();
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const result = await client.generate({
    prompt: 'draw test',
    model: 'labs-mai-image-2.7-flash',
    n: 2,
    size: '1024x1024',
    images: [],
  });

  assert.equal(result.model, 'labs-mai-image-2.7-flash');
  assert.deepEqual(result.images.map((item) => item.url), [
    'http://127.0.0.1:' + upstream.server.address().port + '/api/shared-artifacts/share-0/1',
    'http://127.0.0.1:' + upstream.server.address().port + '/api/shared-artifacts/share-1/1',
  ]);

  const create = upstream.requests.find((item) => item.path === '/api/trpc/conversations.create');
  assert.equal(create.method, 'POST');
  assert.deepEqual(create.json, { 0: { title: 'draw test', modelId: 'mai-image-2-7-flash' } });
  assert.match(create.headers.cookie, /session=offline-test-cookie/);
  assert.equal(create.headers.origin, upstream.origin);
  assert.equal(create.headers.referer, upstream.origin + '/');
  assert.equal(create.headers['x-requested-with'], 'XMLHttpRequest');

  const init = upstream.requests.find((item) => item.path.endsWith('/conversations.addPromptAndInitResponse'));
  assert.deepEqual(init.json, {
    0: {
      conversationId: 'conversation-offline',
      text: 'draw test',
      modelId: 'mai-image-2-7-flash',
      lastMessageId: null,
    },
  });

  const stream = upstream.requests.find((item) => item.path === '/api/chat/stream');
  assert.equal(stream.json.generateImage, true);
  assert.equal(stream.json.aspectRatio, '1:1');
  assert.equal(stream.json.pendingModelMessageId, 'pending-offline');
  assert.equal(typeof stream.json.userLocation.timezone, 'string');
  assert.match(stream.headers.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

  const shareZero = upstream.requests.find((item) => item.path === '/api/share' && item.json.imageIndex === 0);
  const shareOne = upstream.requests.find((item) => item.path === '/api/share' && item.json.imageIndex === 1);
  assert.equal(shareZero.json.modelMessageId, 'pending-offline');
  assert.equal(shareOne.json.modelMessageId, 'pending-offline');
});

test('LabsClient sends reference images to the image edit endpoint', async (t) => {
  const upstream = await startFakeLabs(t);
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  await client.generate({
    prompt: 'edit test',
    images: [{ bytes: PNG_BYTES, contentType: 'image/png', filename: 'reference.png' }],
    n: 1,
    size: '1792x1024',
  });

  const init = upstream.requests.find((item) => item.path.endsWith('/conversations.addImagePromptAndInitResponse'));
  assert.deepEqual(init.json[0].images, [
    {
      imageBase64: PNG_BYTES.toString('base64'),
      imageMimeType: 'image/png',
      imageFileName: 'reference.png',
    },
  ]);
  const stream = upstream.requests.find((item) => item.path === '/api/chat/stream');
  assert.equal(stream.json.generateImage, undefined);
  assert.equal(stream.json.aspectRatio, '16:9');
});

test('LabsClient requires a configured cookie', async (t) => {
  const upstream = await startFakeLabs(t);
  const client = new LabsClient({ baseURL: upstream.origin, timeout: 5000 });
  await assert.rejects(client.generate({ prompt: 'x' }), (error) => {
    assert.ok(error instanceof LabsError);
    assert.equal(error.status, 401);
    assert.equal(error.code, 'authentication_required');
    return true;
  });
});

test('LabsClient maps upstream auth and rate errors', async (t) => {
  const upstream = await startFakeLabs(t, {
    create: ({ res }) => sendJson(res, 403, { error: { message: 'complete consent' } }),
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  await assert.rejects(client.generate({ prompt: 'x' }), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'labs_access_forbidden');
    return true;
  });

  const limited = await startFakeLabs(t, {
    share: ({ res }) => {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7' });
      res.end(JSON.stringify({ error: 'slow down' }));
    },
  });
  const limitedClient = new LabsClient({ cookie: TEST_COOKIE, baseURL: limited.origin, timeout: 5000 });
  await assert.rejects(limitedClient.generate({ prompt: 'x' }), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.headers['retry-after'], '7');
    return true;
  });
});

test('LabsClient maps 451 biometric notice from HTTP and SSE', async (t) => {
  const http451 = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(451, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Biometric notice required before processing this attachment.' } }));
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: http451.origin, timeout: 5000 });
  await assert.rejects(client.generate({ prompt: 'x' }), (error) => {
    assert.ok(error instanceof LabsError);
    assert.equal(error.status, 451);
    assert.equal(error.code, 'labs_biometric_notice_required');
    assert.match(error.message, /biometric notice/i);
    assert.match(error.message, /Biometric notice required before processing this attachment/);
    return true;
  });

  const sse451 = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"error":{"status":451,"message":"Biometric notice required before processing this attachment."}}\r\ndata: [DONE]\r\n');
    },
  });
  const sseClient = new LabsClient({ cookie: TEST_COOKIE, baseURL: sse451.origin, timeout: 5000 });
  await assert.rejects(sseClient.generate({ prompt: 'x' }), (error) => {
    assert.ok(error instanceof LabsError);
    assert.equal(error.status, 451);
    assert.equal(error.code, 'labs_biometric_notice_required');
    return true;
  });
});

test('LabsClient generateVoice tags the prompt and parses SSE audio', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"audio":{"type":"audio/wav","content":"' + WAV_BYTES.toString('base64') + '"}}\r\ndata: [DONE]\r\n');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const result = await client.generateVoice({
    prompt: 'hello voice',
    voice: 'en-US-Harper',
    style: 'neutral',
    model: 'labs-mai-voice-2.1',
  });

  assert.deepEqual(result.audio, [{ url: 'data:audio/wav;base64,' + WAV_BYTES.toString('base64') }]);
  assert.equal(result.model, 'labs-mai-voice-2.1');

  const create = upstream.requests.find((item) => item.path === '/api/trpc/conversations.create');
  assert.deepEqual(create.json, { 0: { title: 'hello voice', modelId: 'mai-voice-2-1' } });

  const init = upstream.requests.find((item) => item.path.endsWith('/conversations.addPromptAndInitResponse'));
  assert.deepEqual(init.json, {
    0: {
      conversationId: 'conversation-offline',
      text: '[en-US-Harper_neutral] hello voice',
      modelId: 'mai-voice-2-1',
      lastMessageId: null,
    },
  });

  const stream = upstream.requests.find((item) => item.path === '/api/chat/stream');
  assert.equal(stream.json.modelId, 'mai-voice-2-1');
  assert.equal(stream.json.generateImage, false);
  assert.equal(stream.json.aspectRatio, undefined);
  assert.equal(typeof stream.json.userLocation.timezone, 'string');
});

test('LabsClient generateVoice shares URL audio before returning', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"audio":{"type":"url","url":"/api/artifacts/private/voice.wav"}}\r\ndata: [DONE]\r\n');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const result = await client.generateVoice({
    prompt: 'voice url',
    voice: 'zh-CN-Mei',
    style: 'neutral',
    model: 'labs-mai-voice-2.1',
  });

  assert.deepEqual(result.audio, [
    { url: 'http://127.0.0.1:' + upstream.server.address().port + '/api/shared-artifacts/share-0/1' },
  ]);

  const share = upstream.requests.find((item) => item.path === '/api/share');
  assert.equal(share.method, 'POST');
  assert.deepEqual(share.json, { modelMessageId: 'pending-offline' });
  assert.equal(share.json.imageIndex, undefined);
  assert.equal(
    upstream.requests.some((item) => item.path === '/api/share/share-0'),
    true,
  );
});

test('LabsClient rejects invalid voice prompts before upstream', async () => {
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: 'http://127.0.0.1:9', timeout: 5000 });

  await assert.rejects(client.generateVoice({ prompt: ' ' }), (error) => {
    assert.ok(error instanceof LabsError);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_prompt');
    return true;
  });

  await assert.rejects(client.generateVoice({ prompt: 'hello', voice: 'bad/voice' }), (error) => {
    assert.ok(error instanceof LabsError);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_voice');
    return true;
  });

  await assert.rejects(client.generateVoice({ prompt: 'hello', voice: 'en-US-Harper', style: 'bad/style' }), (error) => {
    assert.ok(error instanceof LabsError);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_style');
    return true;
  });
});

test('LabsClient decodes audio data URLs and rejects non-audio responses', async (t) => {
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: 'http://127.0.0.1:9', timeout: 5000 });
  const dataUrl = 'data:audio/wav;base64,' + WAV_BYTES.toString('base64');
  const decoded = await client.downloadAudio(dataUrl);
  assert.ok(decoded.bytes.equals(WAV_BYTES));
  assert.equal(decoded.contentType, 'audio/wav');

  const audioUpstream = await startFakeLabs(t, {
    fallback: ({ res, url }) => {
      if (url.pathname === '/api/audio/1') {
        res.writeHead(200, { 'content-type': 'audio/wav' });
        res.end(WAV_BYTES);
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>not audio</html>');
    },
  });
  const upstreamClient = new LabsClient({ cookie: TEST_COOKIE, baseURL: audioUpstream.origin, timeout: 5000 });
  const downloaded = await upstreamClient.downloadAudio(audioUpstream.origin + '/api/audio/1');
  assert.ok(downloaded.bytes.equals(WAV_BYTES));
  assert.equal(downloaded.contentType, 'audio/wav');

  await assert.rejects(
    upstreamClient.downloadAudio(audioUpstream.origin + '/api/audio/not-audio'),
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.code, 'invalid_audio_content');
      return true;
    },
  );
});

test('LabsClient rejects streams that end without images', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: [DONE]\r\n');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  await assert.rejects(client.generate({ prompt: 'x' }), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.code, 'no_images_returned');
    return true;
  });
});

test('LabsClient rejects non-image artifact downloads', async (t) => {
  const upstream = await startFakeLabs(t, {
    artifact: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>not image</html>');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  await assert.rejects(client.download(upstream.origin + '/api/shared-artifacts/share/1'), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.code, 'invalid_image_content');
    return true;
  });
});

test('LabsClient resolves alias and rejects unknown models', async () => {
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: 'http://127.0.0.1:9', timeout: 5000 });
  await assert.rejects(client.generate({ prompt: 'x', model: 'nope' }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_model');
    return true;
  });
});

test('LabsClient trpcGet unwraps data', async (t) => {
  const upstream = await startFakeLabs(t, {
    fallback: ({ res, url }) => {
      assert.equal(url.pathname, '/api/trpc/example.get');
      sendJson(res, 200, trpcData({ ok: true }));
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const data = await client.trpcGet('example.get', { id: 1 });
  assert.deepEqual(data, { ok: true });
});

test('LabsClient transcribe posts audio and parses transcript SSE', async (t) => {
  const upstream = await startFakeLabs(t, {
    stream: ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"type":"text","delta":"你好，","finish_reason":null}\r\ndata: {"type":"text","delta":"世界。","finish_reason":"stop"}\r\ndata: {"transcription_segments":[{"text":"你好，世界。"}]}\r\ndata: [DONE]\r\n');
    },
  });
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: upstream.origin, timeout: 5000 });
  const result = await client.transcribe({
    audio: { bytes: WAV_BYTES, mimeType: 'audio/wav', fileName: 'test.wav' },
    model: 'labs-mai-transcribe-2.5',
    diarize: true,
    hotwords: 'labs proxy',
    transcriptMode: 'clean',
  });

  assert.equal(result.text, '你好，世界。');
  assert.deepEqual(result.segments, [{ text: '你好，世界。' }]);
  assert.equal(result.model, 'labs-mai-transcribe-2.5');

  const create = upstream.requests.find((item) => item.path === '/api/trpc/conversations.create');
  assert.match(create.json[0].title, /^Audio transcription - /);
  assert.equal(create.json[0].modelId, 'mai-transcribe-2-5');

  const init = upstream.requests.find((item) => item.path.endsWith('/conversations.addAudioPromptAndInitResponse'));
  assert.deepEqual(init.json, {
    0: {
      conversationId: 'conversation-offline',
      modelId: 'mai-transcribe-2-5',
      audioBase64: WAV_BYTES.toString('base64'),
      audioMimeType: 'audio/wav',
      audioFileName: 'test.wav',
      lastMessageId: null,
    },
  });

  const stream = upstream.requests.find((item) => item.path === '/api/chat/stream');
  assert.equal(stream.json.modelId, 'mai-transcribe-2-5');
  assert.equal(stream.json.pendingModelMessageId, 'pending-offline');
  assert.equal(stream.json.isFirstMessage, true);
  assert.equal(stream.json.generateImage, undefined);
  assert.equal(stream.json.aspectRatio, undefined);
  assert.equal(stream.json.userLocation, undefined);
  assert.deepEqual(stream.json.transcribeOptions, { diarize: true, hotwords: 'labs proxy', transcriptMode: 'clean' });
  assert.equal(upstream.requests.some((item) => item.path === '/api/share'), false);
});

test('LabsClient transcribe validates audio before upstream', async () => {
  const client = new LabsClient({ cookie: TEST_COOKIE, baseURL: 'http://127.0.0.1:9', timeout: 5000 });

  await assert.rejects(client.transcribe({}), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_audio');
    return true;
  });

  await assert.rejects(client.transcribe({ audio: { bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), mimeType: 'audio/webm' } }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_audio_type');
    return true;
  });

  await assert.rejects(client.transcribe({ audio: { bytes: Buffer.alloc(11 * 1024 * 1024, 1) } }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'audio_too_large');
    return true;
  });
});
