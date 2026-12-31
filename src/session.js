import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DELETED_VALUE = /=\s*deleted(?:[\s;]|$)/i;
const EPOCH_EXPIRY = /expires=thu,\s*01\s+jan\s+1970/i;
const SHELL_SAFE = /^[A-Za-z0-9_.:@%/,-]+$/;

/** Parse a raw cookie header into a name -> value map. */
export function parseCookieJar(raw) {
  const jar = new Map();
  for (const part of String(raw ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    jar.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return jar;
}

/** Serialize a cookie map back into a cookie header value. */
export function formatCookieJar(jar) {
  return [...jar.entries()].map(([name, value]) => name + '=' + value).join('; ');
}

/** Compare two cookie strings by content, ignoring spacing, order, and attributes. */
export function sameCookie(left, right) {
  const sorted = (jar) => [...jar.entries()].map(([name, value]) => name + '=' + value).sort();
  const a = sorted(parseCookieJar(left));
  const b = sorted(parseCookieJar(right));
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/** Metadata about a cookie string. Never returns values. */
export function cookieMetadata(raw) {
  const jar = parseCookieJar(raw);
  return { count: jar.size, names: [...jar.keys()], length: String(raw ?? '').trim().length };
}

/** True when a Set-Cookie line clears the cookie (value 'deleted' or 1970 expiry). */
export function isClearingCookie(line) {
  const text = String(line ?? '');
  return DELETED_VALUE.test(text) || EPOCH_EXPIRY.test(text);
}

function shellQuote(value) {
  if (SHELL_SAFE.test(value)) return value;
  if (value.includes("'")) return '"' + value.replace(/(["\\$`])/g, '\\$1') + '"';
  return "'" + value + "'";
}

function unquote(raw) {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(["\\$`])/g, '$1');
  }
  return raw;
}

/**
 * Insert or replace KEY=value inside dotenv-style text, preserving every
 * other line and the optional 'export ' prefix.
 */
export function upsertEnvValue(text, key, value) {
  const source = String(text ?? '');
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('^([ \t]*(?:export[ \t]+)?' + escaped + '[ \t]*=).*$', 'm');
  const match = pattern.exec(source);
  if (match) {
    return source.slice(0, match.index) + match[1] + shellQuote(value) + source.slice(match.index + match[0].length);
  }
  const prefix = source.length > 0 && !source.endsWith('\n') ? source + '\n' : source;
  return prefix + key + '=' + shellQuote(value) + '\n';
}

/** Read one value out of dotenv-style text. Returns undefined when absent. */
export function parseEnvValue(text, key) {
  const source = String(text ?? '');
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp('^[ \t]*(?:export[ \t]+)?' + escaped + '[ \t]*=(.*)$', 'm').exec(source);
  if (!match) return undefined;
  return unquote(match[1].trim());
}

/** Read a UTF-8 text file, returning null when it does not exist. */
export function readTextFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Atomically write KEY=value into an env file (tmp file + rename, mode 0600).
 * Returns { changed, file } and skips writing when the value is unchanged.
 */
export function writeEnvValue(file, key, value, { mode = 0o600 } = {}) {
  const previous = readTextFile(file);
  const before = previous ?? '';
  const after = upsertEnvValue(before, key, value);
  if (after === before) return { changed: false, file };

  const directory = path.dirname(file);
  const temporary = path.join(directory, '.' + path.basename(file) + '.tmp-' + process.pid + '-' + randomBytes(4).toString('hex'));
  fs.writeFileSync(temporary, after, { mode });
  fs.chmodSync(temporary, mode);
  fs.renameSync(temporary, file);
  return { changed: true, file, bytes: Buffer.byteLength(after) };
}

/**
 * Pick the cookie line out of a browser cookie-export file (line 1 label,
 * line 2 the cookie string). Returns null when no cookie-looking line exists.
 */
export function extractCookieFromExport(text) {
  let best = null;
  let bestScore = -1;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.indexOf('=') <= 0) continue;
    const score = ((trimmed.match(/;/g) ?? []).length) * 2
      + (/appserviceauthsession/i.test(trimmed) ? 100 : 0);
    if (score > bestScore) {
      best = trimmed;
      bestScore = score;
    }
  }
  return best;
}

function message(error) {
  return error && error.message ? error.message : String(error);
}

function currentCookie(client) {
  if (client && typeof client.cookieHeader === 'function') return client.cookieHeader();
  return String(client?.cookie ?? '');
}

function collectSetCookies(response) {
  const headers = response?.headers;
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  return [headers.get('set-cookie')].filter(Boolean);
}

async function probeSession(client, endpoints) {
  for (const endpoint of endpoints) {
    let response;
    try {
      ({ response } = await client.request(endpoint, {
        method: 'GET',
        headers: { accept: 'application/json' },
      }));
    } catch (error) {
      return { alive: null, error: message(error) };
    }
    const setCookie = collectSetCookies(response);
    if (response.status === 200) return { alive: true, endpoint, setCookie };
    if (response.status === 404 && endpoint.startsWith('/.auth/')) continue;
    if (response.status === 401 || response.status === 403) {
      return { alive: false, endpoint, status: response.status, setCookie };
    }
    return { alive: null, endpoint, status: response.status, setCookie };
  }
  return { alive: null, error: 'no probe endpoint is available' };
}

function parseCount(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

const DEFAULT_KEEPALIVE_ENDPOINTS = ['/.auth/me'];

/**
 * Runtime session maintenance for a LabsClient: applies new cookies without a
 * restart, keeps the Easy Auth session alive, and optionally watches cookie
 * export files. Never logs cookie values.
 */
export class SessionStore {
  constructor(options = {}) {
    this.client = options.client;
    this.envFile = options.envFile ?? null;
    this.cookieSources = (options.cookieSources ?? []).filter((file) => typeof file === 'string' && file.length > 0);
    this.pollSeconds = parseCount(options.pollSeconds, 15);
    this.keepAliveMinutes = parseCount(options.keepAliveMinutes, 20);
    this.keepAliveEndpoints = Array.isArray(options.keepAliveEndpoints) && options.keepAliveEndpoints.length > 0
      ? options.keepAliveEndpoints
      : DEFAULT_KEEPALIVE_ENDPOINTS;
    this.probe = typeof options.probe === 'function' ? options.probe : null;
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.onExpired = typeof options.onExpired === 'function' ? options.onExpired : null;
    this.refreshCooldownMs = parseCount(options.refreshCooldownMinutes, 10) * 60_000;
    this._lastRefreshAt = 0;
    this._refreshing = false;
    this.timers = [];
    this.state = {
      state: 'unknown',
      lastCheckedAt: null,
      lastError: null,
      applies: 0,
      lastAppliedAt: null,
      lastAppliedSource: null,
    };
  }

  snapshot() {
    const cookie = currentCookie(this.client);
    const metadata = cookieMetadata(cookie);
    return {
      state: this.state.state,
      configured: Boolean(cookie.length > 0),
      lastCheckedAt: this.state.lastCheckedAt,
      lastError: this.state.lastError,
      applies: this.state.applies,
      lastAppliedAt: this.state.lastAppliedAt,
      lastAppliedSource: this.state.lastAppliedSource,
      cookie: metadata,
      keepAliveMinutes: this.keepAliveMinutes,
      sources: [...this.cookieSources],
      envFile: this.envFile,
    };
  }

  applyCookie(raw, { source = 'manual', persist = true } = {}) {
    const value = String(raw ?? '').trim();
    if (!value) throw new TypeError('cookie must not be empty');
    if (/[\r\n]/.test(value)) throw new TypeError('cookie must not contain newlines');
    if (typeof this.client?.setCookie !== 'function') {
      const error = new Error('client does not support runtime cookie updates');
      error.code = 'session_client_unsupported';
      throw error;
    }

    this.client.setCookie(value);
    const metadata = cookieMetadata(value);
    const persisted = persist && this.envFile
      ? writeEnvValue(this.envFile, 'LABS_COOKIE', value)
      : { changed: false, file: null };

    this.state.applies += 1;
    this.state.lastAppliedAt = this.now();
    this.state.lastAppliedSource = source;
    this.log({
      event: 'cookie-applied',
      source,
      names: metadata.names,
      count: metadata.count,
      length: metadata.length,
      persisted: Boolean(persisted.changed),
      file: persisted.file ?? null,
    });
    return { cookie: metadata, persisted: Boolean(persisted.changed) };
  }

  reloadEnv() {
    if (!this.envFile) return { changed: false, reason: 'env file is not configured' };
    const text = readTextFile(this.envFile);
    if (text === null) return { changed: false, reason: 'env file is missing' };
    const value = parseEnvValue(text, 'LABS_COOKIE');
    if (!value) return { changed: false, reason: 'LABS_COOKIE is not set' };
    if (sameCookie(value, currentCookie(this.client))) return { changed: false, reason: 'cookie is unchanged' };
    this.applyCookie(value, { source: 'env-file:' + this.envFile, persist: false });
    return { changed: true, source: this.envFile };
  }

  async probeOnce() {
    const configured = typeof this.client?.authenticated === 'function'
      ? this.client.authenticated()
      : currentCookie(this.client).length > 0;
    if (!configured) {
      this.state.state = 'unconfigured';
      this.state.lastCheckedAt = this.now();
      this.state.lastError = null;
      return this.snapshot();
    }

    const before = currentCookie(this.client);
    let result;
    try {
      result = this.probe ? await this.probe(this.client) : await probeSession(this.client, this.keepAliveEndpoints);
    } catch (error) {
      this.state.state = 'unknown';
      this.state.lastCheckedAt = this.now();
      this.state.lastError = message(error);
      return this.snapshot();
    }

    const after = currentCookie(this.client);
    const clearing = (result.setCookie ?? []).some(isClearingCookie);
    if (clearing && !sameCookie(before, after) && typeof this.client?.setCookie === 'function') {
      this.client.setCookie(before);
    }

    const nextState = result.alive === true ? 'alive'
      : result.alive === false ? 'expired'
        : 'unknown';
    if (nextState !== this.state.state) {
      this.log({ event: 'session-state', state: nextState, endpoint: result.endpoint ?? null });
    }
    this.state.state = nextState;
    this.state.lastCheckedAt = this.now();
    this.state.lastError = result.error ?? null;

    if (nextState === 'expired' && this.onExpired && !this._refreshing
        && (this.now() - this._lastRefreshAt) >= this.refreshCooldownMs) {
      this._refreshing = true;
      this._lastRefreshAt = this.now();
      this.log({ event: 'auto-refresh-triggered', cooldownMs: this.refreshCooldownMs });
      Promise.resolve()
        .then(() => this.onExpired())
        .catch((error) => this.log({ event: 'auto-refresh-failed', error: message(error) }))
        .finally(() => { this._refreshing = false; });
    }

    if (result.alive === true && !clearing && !sameCookie(before, after) && this.envFile) {
      const persisted = writeEnvValue(this.envFile, 'LABS_COOKIE', after);
      if (persisted.changed) {
        this.log({ event: 'cookie-renewed', names: cookieMetadata(after).names, length: cookieMetadata(after).length });
      }
    }
    return this.snapshot();
  }

  async pollSourcesOnce() {
    let adopted = false;
    for (const file of this.cookieSources) {
      const text = readTextFile(file);
      if (text === null) continue;
      const cookie = extractCookieFromExport(text);
      if (!cookie) continue;
      if (sameCookie(cookie, currentCookie(this.client))) continue;
      try {
        this.applyCookie(cookie, { source: 'file:' + file, persist: true });
        adopted = true;
      } catch (error) {
        this.log({ event: 'source-apply-failed', file, error: message(error) });
      }
    }

    // A freshly adopted cookie deserves an immediate liveness check instead of
    // showing a stale state until the next keep-alive tick.
    if (adopted) {
      setImmediate(() => {
        this.probeOnce().catch((error) => this.log({ event: 'keepalive-failed', error: message(error) }));
      });
    }
    return adopted;
  }

  start() {
    this.stop();
    this.timers = [];
    if (this.keepAliveMinutes > 0) {
      const timer = setInterval(() => {
        this.probeOnce().catch((error) => this.log({ event: 'keepalive-failed', error: message(error) }));
      }, this.keepAliveMinutes * 60_000);
      timer.unref?.();
      this.timers.push(timer);
    }
    if (this.cookieSources.length > 0 && this.pollSeconds > 0) {
      const timer = setInterval(() => {
        this.pollSourcesOnce().catch((error) => this.log({ event: 'source-watch-failed', error: message(error) }));
      }, Math.max(1, this.pollSeconds) * 1000);
      timer.unref?.();
      this.timers.push(timer);
    }

    // First run: adopt a freshly exported cookie immediately, then probe the
    // session. An adopted cookie probes itself, so only probe when nothing new
    // was adopted.
    Promise.resolve(this.pollSourcesOnce())
      .catch((error) => {
        this.log({ event: 'source-watch-failed', error: message(error) });
        return false;
      })
      .then((adopted) => {
        if (adopted) return;
        this.probeOnce().catch((error) => this.log({ event: 'keepalive-failed', error: message(error) }));
      });
    return this;
  }

  stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    return this;
  }
}
