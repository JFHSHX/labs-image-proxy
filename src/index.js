import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { LabsClient } from './labs-client.js';
import { SessionStore } from './session.js';
import { createGateway } from './server.js';

export { createGateway };
export { SessionStore };
export { models, normalizeModel } from './models.js';

const DEFAULT_COOKIE_SOURCES = ['Cookie.txt'];

export function defaultEnvFile() {
  return join(fileURLToPath(import.meta.url), '..', '..', '.env');
}

function splitList(value) {
  return String(value ?? '')
    .split(/[;,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseEnvCount(value, fallback, label) {
  if (value === undefined || value === '' || value === null) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new TypeError(label + ' must be a non-negative number');
  return number;
}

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
  const session = new SessionStore({
    client,
    envFile: (env.LABS_ENV_FILE ?? '').trim() || defaultEnvFile(),
    cookieSources: splitList(env.LABS_COOKIE_SOURCES ?? '').length > 0
      ? splitList(env.LABS_COOKIE_SOURCES)
      : DEFAULT_COOKIE_SOURCES,
    pollSeconds: parseEnvCount(env.LABS_SESSION_POLL_SECONDS, 15, 'LABS_SESSION_POLL_SECONDS'),
    keepAliveMinutes: parseEnvCount(env.LABS_KEEPALIVE_MINUTES, 20, 'LABS_KEEPALIVE_MINUTES'),
    log: (entry) => console.log('[session] ' + JSON.stringify(entry)),
    onExpired: (env.LABS_AUTO_REFRESH ?? '1') !== '0' ? () => {
      try {
        const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
        const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'labs-session-refresh.js')], {
          detached: true,
          stdio: 'ignore',
          cwd: repoRoot,
          env: process.env,
        });
        child.unref();
      } catch {
        // fire-and-forget: never let refresh spawning affect the gateway
      }
    } : null,
  });

  const server = createGateway({ client, apiKey: env.PROXY_API_KEY ?? '', session });
  const port = parsePort(env.PORT);

  server.on('error', (error) => {
    console.error('labs-image-proxy server error: ' + error.message);
    process.exitCode = 1;
  });
  server.listen(port, address.trim(), () => {
    const bound = server.address();
    const boundPort = typeof bound === 'object' && bound ? bound.port : port;
    console.log('labs-image-proxy listening on http://' + address.trim() + ':' + boundPort);
    session.start();
  });
  server.on('close', () => session.stop());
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
