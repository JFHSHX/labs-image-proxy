import http from 'node:http';
import { once } from 'node:events';

export const TEST_COOKIE = 'session=offline-test-cookie; theme=offline';
export const TEST_API_KEY = 'offline-gateway-key';

export const PNG_BYTES = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82,
  0, 0, 0, 1, 0, 0, 0, 1,
]);

export const WAV_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
  0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x44, 0xac, 0x00, 0x00, 0x88, 0x58, 0x01, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61,
  0x00, 0x00, 0x00, 0x00,
]);

export const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10,
  0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0xff, 0xd9,
]);

export async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export function sendJson(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    ...headers,
  });
  res.end(body);
}

export function trpcData(value) {
  return [{ result: { data: { json: value } } }];
}

export async function listenServer(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    if (!server.listening) return;
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const address = server.address();
  return {
    server,
    origin: `http://127.0.0.1:${address.port}`,
    port: address.port,
  };
}

export async function startHttpServer(t, handler) {
  const server = http.createServer(handler);
  return listenServer(t, server);
}

export async function startFakeLabs(t, handlers = {}) {
  const requests = [];
  const handlerErrors = [];

  const { origin, server } = await startHttpServer(t, (req, res) => {
    (async () => {
      const body = await readBody(req);
      const url = new URL(req.url ?? '/', 'http://offline.labs.test');
      let json;
      if (body.length > 0 && String(req.headers['content-type'] ?? '').includes('json')) {
        try {
          json = JSON.parse(body.toString('utf8'));
        } catch {
          // The main test asserts the exact body when malformed JSON matters.
        }
      }
      const record = {
        method: req.method,
        path: url.pathname,
        search: url.search,
        headers: req.headers,
        body,
        json,
      };
      requests.push(record);
      const context = { req, res, url, body, json, record };

      if (url.pathname === '/api/trpc/conversations.create') {
        if (handlers.create) await handlers.create(context);
        else sendJson(res, 200, trpcData({ id: 'conversation-offline' }));
        return;
      }
      if (url.pathname === '/api/trpc/conversations.addPromptAndInitResponse'
          || url.pathname === '/api/trpc/conversations.addImagePromptAndInitResponse'
          || url.pathname === '/api/trpc/conversations.addAudioPromptAndInitResponse') {
        if (handlers.init) await handlers.init(context);
        else sendJson(res, 200, trpcData({ modelMessage: { id: 'pending-offline' } }));
        return;
      }
      if (url.pathname === '/api/chat/stream') {
        if (handlers.stream) await handlers.stream(context);
        else {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end('data: {"images":["/generated/default.png"]}\r\ndata: [DONE]\r\n');
        }
        return;
      }
      if (url.pathname === '/api/share') {
        if (handlers.share) await handlers.share(context);
        else sendJson(res, 200, { id: 'share-' + String(json?.imageIndex ?? 0) });
        return;
      }
      if (url.pathname.startsWith('/api/share/')) {
        if (handlers.shareDetail) await handlers.shareDetail(context);
        else {
          const shareId = decodeURIComponent(url.pathname.split('/').pop() ?? 'share');
          sendJson(res, 200, {
            id: shareId,
            messages: [{ primaryArtifact: { url: '/api/shared-artifacts/' + shareId + '/1' } }],
          });
        }
        return;
      }
      if (url.pathname.startsWith('/api/shared-artifacts/')) {
        if (handlers.artifact) await handlers.artifact(context);
        else {
          res.writeHead(200, { 'content-type': 'image/png' });
          res.end(PNG_BYTES);
        }
        return;
      }
      if (handlers.fallback) {
        await handlers.fallback(context);
        return;
      }
      sendJson(res, 404, { error: 'Unexpected offline upstream route' });
    })().catch((error) => {
      handlerErrors.push(error);
      if (!res.headersSent) sendJson(res, 500, { error: error.message });
      else res.destroy(error);
    });
  });

  return { server, origin, requests, handlerErrors };
}

export function httpRequest(url, options = {}) {
  const method = options.method ?? 'GET';
  const headers = options.headers ?? {};
  const body = options.body;

  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const responseBody = Buffer.concat(chunks);
        const text = responseBody.toString('utf8');
        let json = null;
        if (text && String(res.headers['content-type'] ?? '').includes('json')) {
          try {
            json = JSON.parse(text);
          } catch (error) {
            reject(error);
            return;
          }
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: responseBody,
          text,
          json,
        });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
