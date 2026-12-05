import { Agent, request as httpsRequest } from 'node:https';
import { Buffer } from 'node:buffer';

class IPv4Agent extends Agent {
  createConnection(options, callback) {
    return super.createConnection({ ...options, family: 4, autoSelectFamily: false }, callback);
  }
}

const agent = new IPv4Agent({ keepAlive: true, keepAliveMsecs: 1000, maxSockets: 24, scheduling: 'lifo' });

async function* once(payload) {
  if (payload.length > 0) yield payload;
}

function headersOf(response) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    headers.set(name, Array.isArray(value) ? value.join('; ') : String(value));
  }
  return headers;
}

export async function ipv4Fetch(input, options = {}) {
  const url = typeof input === 'string' ? new URL(input) : new URL(input.url ?? input.href, input);
  if (url.protocol !== 'https:') return fetch(input, options);

  const method = options.method || 'GET';
  const headers = {};
  for (const [name, value] of new Headers(options.headers || {}).entries()) headers[name] = value;
  const body = options.body === undefined
    ? undefined
    : (Buffer.isBuffer(options.body) ? options.body : Buffer.from(String(options.body)));
  if (body && !Object.prototype.hasOwnProperty.call(headers, 'content-length')) {
    headers['content-length'] = String(body.length);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let request = null;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const abort = () => {
      const error = new Error('This operation was aborted');
      error.name = 'AbortError';
      fail(error);
      request?.destroy();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        const error = new Error('This operation was aborted');
        error.name = 'AbortError';
        reject(error);
        return;
      }
      options.signal.addEventListener('abort', abort, { once: true });
    }
    request = httpsRequest(url, { method, headers, agent });
    request.on('response', (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener?.('abort', abort);
        const payload = Buffer.concat(chunks);
        resolve({
          status: response.statusCode,
          ok: response.statusCode >= 200 && response.statusCode < 300,
          headers: headersOf(response),
          async arrayBuffer() {
            return payload;
          },
          async text() {
            return payload.toString('utf8');
          },
          async json() {
            return JSON.parse(payload.toString('utf8'));
          },
          clone() {
            return {
              async arrayBuffer() { return payload; },
              async text() { return payload.toString('utf8'); },
              async json() { return JSON.parse(payload.toString('utf8')); },
            };
          },
          body: once(payload),
        });
      });
      response.on('error', fail);
    });
    request.on('error', fail);
    if (body) request.write(body);
    request.end();
  });
}
