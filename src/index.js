import { pathToFileURL } from 'node:url';

import { LabsClient } from './labs-client.js';
import { createGateway } from './server.js';

export { createGateway };
export { models, normalizeModel } from './models.js';

export function parsePort(value) {
  if (value === undefined || value === '') return 8789;
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) throw new TypeError('PORT must be an integer from 0 to 65535');
  const port = Number(normalized);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError('PORT must be an integer from 0 to 65535');
  }
  return port;
}

export function parseTimeout(value) {
  if (value === undefined || value === '') return undefined;
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) throw new TypeError('LABS_TIMEOUT must be a positive integer in milliseconds');
  const timeout = Number(normalized);
  if (!Number.isSafeInteger(timeout) || timeout <= 0) {
    throw new TypeError('LABS_TIMEOUT must be a positive integer in milliseconds');
  }
  return timeout;
}

export function startGateway(env = process.env) {
  const address = env.ADDR ?? '127.0.0.1';
  if (address.trim() === '') throw new TypeError('ADDR must not be empty');

  const client = new LabsClient({
    cookie: env.LABS_COOKIE,
    baseURL: env.LABS_BASE_URL,
    timeout: parseTimeout(env.LABS_TIMEOUT),
  });
  const server = createGateway({ client, apiKey: env.PROXY_API_KEY ?? '' });
  const port = parsePort(env.PORT);

  server.on('error', (error) => {
    console.error('labs-image-proxy server error: ' + error.message);
    process.exitCode = 1;
  });
  server.listen(port, address.trim(), () => {
    const bound = server.address();
    const boundPort = typeof bound === 'object' && bound ? bound.port : port;
    console.log('labs-image-proxy listening on http://' + address.trim() + ':' + boundPort);
  });
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    startGateway();
  } catch (error) {
    console.error('labs-image-proxy failed to start: ' + error.message);
    process.exitCode = 1;
  }
}
