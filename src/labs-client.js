import { randomBytes } from 'node:crypto';

import { ipv4Fetch } from './http-ipv4.js';

import { isClearingCookie, parseCookieJar } from './session.js';

import { DEFAULT_STYLE, DEFAULT_TRANSCRIBE_MODEL, DEFAULT_VOICE, DEFAULT_VOICE_MODEL, canonicalModel, resolveModel } from './models.js';

const DEFAULT_BASE_URL = 'https://labs.microsoft.ai';
const DEFAULT_TIMEOUT = 300_000;
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_TRANSCRIBE_BYTES = 10 * 1024 * 1024;
const TRANSCRIBE_TYPES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const AUDIO_TYPES = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave',
  'audio/ogg', 'audio/oga', 'audio/aac', 'audio/mp4', 'audio/flac', 'audio/webm',
]);

export class LabsError extends Error {
  constructor(status, code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'LabsError';
    this.status = status;
    this.code = code;
    this.type = options.type ?? (status === 401 ? 'authentication_error'
      : status === 429 ? 'rate_limit_error'
        : status === 400 ? 'invalid_request_error' : 'upstream_error');
    this.headers = options.headers ?? {};
  }
}

function traceparent() {
  return '00-' + randomBytes(16).toString('hex') + '-' + randomBytes(8).toString('hex') + '-01';
}

function cleanText(value, fallback = '') {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return text ? text.slice(0, 500) : fallback;
}

function responseMessage(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload.error === 'string') return cleanText(payload.error);
  if (payload.error && typeof payload.error === 'object') {
    return cleanText(payload.error.message || payload.error.code);
  }
  return cleanText(payload.message || payload.detail || payload.code);
}

function biometricNotice(detail) {
  const suffix = detail ? ': ' + detail : '';
  return new LabsError(451, 'labs_biometric_notice_required',
    'MAI Labs requires accepting the biometric notice before processing this attachment. Open MAI Labs in a browser, sign in, and complete the consent notice once (for audio uploads, upload any audio file and accept the notice, or run scripts/accept-audio-consent.js with your cookie)' + suffix,
    { type: 'upstream_error' });
}

function mapHttpError(response, payload, stage) {
  const detail = responseMessage(payload);
  const suffix = detail ? ': ' + detail : '';
  if (response.status === 401) {
    return new LabsError(401, 'authentication_required',
      'MAI Labs requires a valid signed-in cookie. Update LABS_COOKIE' + suffix,
      { headers: { 'WWW-Authenticate': 'Cookie realm="labs.microsoft.ai"' } });
  }
  if (response.status === 403) {
    return new LabsError(403, 'labs_access_forbidden',
      'MAI Labs rejected the session. Open Labs in a browser and complete sign-in, legal/age, or image-consent steps' + suffix);
  }
  if (response.status === 429) {
    const retryAfter = response.headers.get('retry-after');
    return new LabsError(429, 'rate_limited', 'MAI Labs rate limit reached' + suffix, {
      headers: retryAfter && /^\d+$/.test(retryAfter) ? { 'retry-after': retryAfter } : {},
    });
  }
  if (response.status === 451) {
    return biometricNotice(detail);
  }
  if (response.status === 408 || response.status === 504) {
    return new LabsError(504, 'generation_timeout', 'MAI Labs timed out during ' + stage + suffix);
  }
  return new LabsError(response.status >= 500 ? 502 : response.status,
    'labs_upstream_error', 'MAI Labs ' + stage + ' failed with HTTP ' + response.status + suffix);
}

function unwrapTrpc(payload) {
  const envelope = Array.isArray(payload) ? payload[0] : payload?.[0] ?? payload;
  if (!envelope || typeof envelope !== 'object') {
    throw new LabsError(502, 'invalid_trpc_response', 'MAI Labs returned an invalid tRPC envelope');
  }
  if (envelope.error) {
    const nested = envelope.error.json ?? envelope.error;
    const message = responseMessage(nested) || 'MAI Labs tRPC request failed';
    const status = Number(nested?.data?.httpStatus ?? nested?.status ?? 502);
    if (status === 451) throw biometricNotice(message);
    throw new LabsError(status === 401 ? 401 : status === 403 ? 403 : status === 429 ? 429 : 502,
      status === 401 ? 'authentication_required' : status === 429 ? 'rate_limited' : 'labs_trpc_error', message);
  }
  let data = envelope.result?.data ?? envelope.result ?? envelope.data ?? envelope;
  if (data && typeof data === 'object' && data.json && typeof data.json === 'object') data = data.json;
  return data;
}

function sniffImage(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
  return '';
}

function sniffAudio(bytes) {
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio/wav';
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'fLaC') return 'audio/flac';
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x4f, 0x67, 0x67, 0x53]))) return 'audio/ogg';
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'audio/webm';
  if (bytes.length >= 8 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([0x49, 0x44, 0x33]))) return 'audio/mpeg';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] === 0xf1 || bytes[1] === 0xf9)) return 'audio/aac';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  return '';
}

function voiceTag(value, label, fallback) {
  const text = String(value ?? fallback ?? '').trim();
  if (!text || /[\r\n\[\]:]/.test(text) || !/^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(text) || text.length > 64) {
    throw new LabsError(400, 'invalid_' + label,
      label + ' must use letters, digits, spaces, underscores, or hyphens');
  }
  return text;
}

function buildVoicePrompt(prompt, voice, style) {
  const text = String(prompt ?? '').trim();
  if (!text) throw new LabsError(400, 'invalid_prompt', 'prompt must not be empty');
  return '[' + voiceTag(voice, 'voice', DEFAULT_VOICE) + '_' + voiceTag(style, 'style', DEFAULT_STYLE) + '] ' + text;
}

export function resolveAspectRatio(size) {
  if (size === undefined || size === null || size === '' || size === 'auto') return undefined;
  const value = String(size).trim().toLowerCase();
  if (['16:9', '1792x1024', '1536x1024', '1344x768'].includes(value)) return '16:9';
  if (['4:3', '1152x864'].includes(value)) return '4:3';
  if (['1:1', '1024x1024'].includes(value)) return '1:1';
  if (['3:4', '864x1152'].includes(value)) return '3:4';
  if (['9:16', '1024x1792', '1024x1536', '768x1344'].includes(value)) return '9:16';
  throw new LabsError(400, 'invalid_size',
    'Unsupported size. Use 16:9, 4:3, 1:1, 3:4, 9:16, or a matching OpenAI pixel size.');
}

function validateImage(image, index) {
  if (!image || !Buffer.isBuffer(image.bytes) || image.bytes.length === 0) {
    throw new LabsError(400, 'invalid_image', 'Reference image ' + (index + 1) + ' has no bytes');
  }
  const detected = sniffImage(image.bytes);
  const declared = String(image.contentType || '').split(';', 1)[0].toLowerCase();
  const contentType = IMAGE_TYPES.has(detected) ? detected : declared;
  if (!IMAGE_TYPES.has(contentType)) {
    throw new LabsError(400, 'invalid_image_type',
      'Reference images must be JPEG, PNG, or WebP');
  }
  return {
    imageBase64: image.bytes.toString('base64'),
    imageMimeType: contentType,
    imageFileName: cleanText(image.filename, 'reference-' + (index + 1) + '.' + contentType.split('/')[1])
      .replace(/[\\/]/g, '_'),
  };
}

export class LabsClient {
  constructor(options = {}) {
    this.cookie = String(options.cookie ?? '').trim();
    if (/[\r\n]/.test(this.cookie)) throw new TypeError('LABS_COOKIE must not contain newlines');
    this.baseURL = new URL(options.baseURL || DEFAULT_BASE_URL);
    if (!['http:', 'https:'].includes(this.baseURL.protocol)) throw new TypeError('LABS_BASE_URL must use HTTP(S)');
    this.baseURL.pathname = this.baseURL.pathname.replace(/\/+$/, '') || '/';
    this.timeout = options.timeout === undefined ? DEFAULT_TIMEOUT : Number(options.timeout);
    if (!Number.isSafeInteger(this.timeout) || this.timeout <= 0) throw new TypeError('timeout must be positive milliseconds');
    this.fetchImpl = options.fetchImpl ?? ipv4Fetch;
    this.jar = parseCookieJar(this.cookie);
  }

  authenticated() {
    return this.cookie.length > 0;
  }

  /** Replace the session cookie at runtime (manual refresh, no restart). */
  setCookie(cookie) {
    const value = String(cookie ?? '').trim();
    if (/[\r\n]/.test(value)) throw new TypeError('LABS_COOKIE must not contain newlines');
    this.cookie = value;
    this.jar = parseCookieJar(value);
    return this.cookieHeader();
  }

  cookieHeader() {
    return [...this.jar.entries()].map(([name, value]) => name + '=' + value).join('; ');
  }

  captureCookies(response, origin) {
    if (origin !== this.baseURL.origin) return;
    const values = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
    for (const line of values) {
      // Ignore logouts: Easy Auth clears the session with a 1970 expiry.
      if (isClearingCookie(line)) continue;
      const pair = line.split(';', 1)[0];
      const at = pair.indexOf('=');
      if (at > 0) this.jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
  }

  async request(input, options = {}, settings = {}) {
    let url = new URL(input, this.baseURL);
    let method = options.method || 'GET';
    let body = options.body;
    const maxRedirects = settings.download ? 5 : 3;

    for (let redirects = 0; ; redirects++) {
      if (!['http:', 'https:'].includes(url.protocol)) {
        throw new LabsError(502, 'invalid_image_url', 'Only HTTP(S) URLs are supported');
      }
      if (!settings.download && url.origin !== this.baseURL.origin) {
        throw new LabsError(401, 'authentication_required', 'MAI Labs redirected the API request off-site; sign in again');
      }
      if (settings.download && url.protocol !== 'https:' && url.origin !== this.baseURL.origin) {
        throw new LabsError(502, 'invalid_image_url', 'External image URLs must use HTTPS');
      }
      if (settings.download && url.origin !== this.baseURL.origin
          && /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.hostname)) {
        throw new LabsError(502, 'invalid_image_url', 'Image URL points to a private or local address');
      }

      const headers = new Headers(options.headers || {});
      headers.set('user-agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
      headers.set('accept-language', 'zh-CN,zh;q=0.9,en;q=0.8');
      if (url.origin === this.baseURL.origin) {
        headers.set('origin', this.baseURL.origin);
        headers.set('referer', this.baseURL.origin + '/');
        headers.set('x-requested-with', 'XMLHttpRequest');
        headers.set('sec-fetch-site', 'same-origin');
        headers.set('sec-fetch-mode', 'cors');
        headers.set('sec-fetch-dest', 'empty');
      }
      if (url.origin === this.baseURL.origin && this.cookieHeader()) headers.set('cookie', this.cookieHeader());
      else headers.delete('cookie');

      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(this.timeout),
        });
      } catch (error) {
        const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        throw new LabsError(timedOut ? 504 : 502, timedOut ? 'generation_timeout' : 'labs_network_error',
          timedOut ? 'MAI Labs request timed out' : 'Could not reach MAI Labs: ' + cleanText(error?.message), { cause: error });
      }
      this.captureCookies(response, url.origin);

      if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
      const location = response.headers.get('location');
      if (!location || redirects >= maxRedirects) {
        throw new LabsError(401, 'authentication_required', 'MAI Labs returned an unresolved redirect; sign in again');
      }
      const next = new URL(location, url);
      if (next.origin !== this.baseURL.origin && !settings.download) {
        throw new LabsError(401, 'authentication_required', 'MAI Labs redirected to a login or external page');
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
        headers.delete('content-type');
      }
      url = next;
    }
  }

  async trpcGet(procedure, input) {
    const query = input === undefined ? '' : '?input=' + encodeURIComponent(JSON.stringify(input));
    const { response } = await this.request('/api/trpc/' + procedure + query, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const text = await response.text();
    let payload;
    if (text) {
      try { payload = JSON.parse(text); } catch { /* mapped below */ }
    }
    if (!response.ok) throw mapHttpError(response, payload, procedure);
    if (payload === undefined) throw new LabsError(502, 'invalid_trpc_response', 'MAI Labs returned non-JSON tRPC data');
    return unwrapTrpc(payload);
  }

  async trpc(procedure, input) {
    const { response } = await this.request('/api/trpc/' + procedure + '?batch=1', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ 0: input }),
    });
    const text = await response.text();
    let payload;
    if (text) {
      try { payload = JSON.parse(text); } catch { /* mapped below */ }
    }
    if (!response.ok) throw mapHttpError(response, payload, procedure);
    if (payload === undefined) throw new LabsError(502, 'invalid_trpc_response', 'MAI Labs returned non-JSON tRPC data');
    return unwrapTrpc(payload);
  }

  async shareImage(modelMessageId, imageIndex) {
    const create = await this.request('/api/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ modelMessageId, imageIndex }),
    });
    const createText = await create.response.text();
    let createPayload;
    if (createText) {
      try { createPayload = JSON.parse(createText); } catch { /* mapped below */ }
    }
    if (!create.response.ok) throw mapHttpError(create.response, createPayload, 'share creation');
    if (createPayload === undefined) throw new LabsError(502, 'invalid_share_response', 'MAI Labs returned non-JSON share data');
    const shareId = typeof createPayload.id === 'string' ? createPayload.id : createPayload.share?.id;
    if (typeof shareId !== 'string' || !shareId) {
      throw new LabsError(502, 'invalid_share_response', 'MAI Labs did not return a share id');
    }

    const detail = await this.request('/api/share/' + shareId, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const detailText = await detail.response.text();
    let detailPayload;
    if (detailText) {
      try { detailPayload = JSON.parse(detailText); } catch { /* mapped below */ }
    }
    if (!detail.response.ok) throw mapHttpError(detail.response, detailPayload, 'share image lookup');
    if (detailPayload === undefined) throw new LabsError(502, 'invalid_share_response', 'MAI Labs returned non-JSON share data');
    const message = Array.isArray(detailPayload?.messages)
      ? detailPayload.messages.find((item) => item?.primaryArtifact?.url)
      : null;
    const relative = message?.primaryArtifact?.url;
    if (typeof relative !== 'string' || !relative) {
      throw new LabsError(502, 'invalid_share_response', 'MAI Labs share did not include an image artifact');
    }
    return new URL(relative, this.baseURL).href;
  }

    async shareAudio(modelMessageId) {
    const create = await this.request('/api/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ modelMessageId }),
    });
    const createText = await create.response.text();
    let createPayload;
    if (createText) {
      try { createPayload = JSON.parse(createText); } catch { /* mapped below */ }
    }
    if (!create.response.ok) throw mapHttpError(create.response, createPayload, 'share creation');
    if (createPayload === undefined) throw new LabsError(502, 'invalid_share_response', 'MAI Labs returned non-JSON share data');
    const shareId = typeof createPayload.id === 'string' ? createPayload.id : createPayload.share?.id;
    if (typeof shareId !== 'string' || !shareId) {
      throw new LabsError(502, 'invalid_share_response', 'MAI Labs did not return a share id');
    }

    const detail = await this.request('/api/share/' + shareId, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const detailText = await detail.response.text();
    let detailPayload;
    if (detailText) {
      try { detailPayload = JSON.parse(detailText); } catch { /* mapped below */ }
    }
    if (!detail.response.ok) throw mapHttpError(detail.response, detailPayload, 'share audio lookup');
    if (detailPayload === undefined) throw new LabsError(502, 'invalid_share_response', 'MAI Labs returned non-JSON share data');

    const message = Array.isArray(detailPayload?.messages)
      ? detailPayload.messages.find((item) => item?.primaryArtifact?.url)
      : null;
    const artifact = message?.primaryArtifact;
    const relative = typeof artifact?.url === 'string' ? artifact.url : '';
    if (!relative) {
      throw new LabsError(502, 'invalid_share_response', 'MAI Labs share did not include an audio artifact');
    }
    const declared = typeof artifact?.mimeType === 'string' ? artifact.mimeType.toLowerCase() : '';
    return {
      shareId,
      url: new URL(relative, this.baseURL).href,
      contentType: AUDIO_TYPES.has(declared) ? declared : 'audio/mpeg',
    };
  }

  async generate({ prompt, model, n = 1, size, images = [] }) {
    if (!this.authenticated()) {
      throw new LabsError(401, 'authentication_required',
        'MAI Labs requires sign-in. Set LABS_COOKIE from an authenticated labs.microsoft.ai browser session.');
    }
    const text = String(prompt ?? '').trim();
    if (!text) throw new LabsError(400, 'invalid_prompt', 'prompt must not be empty');
    if ([...text].length > 32_000) throw new LabsError(400, 'invalid_prompt', 'prompt exceeds 32000 characters');
    if (!Number.isInteger(n) || n < 1 || n > 4) throw new LabsError(400, 'invalid_n', 'n must be from 1 to 4');
    if (!Array.isArray(images) || images.length > 4) throw new LabsError(400, 'invalid_image_count', 'Use at most 4 reference images');

    const upstreamModel = resolveModel(model);
    const aspectRatio = resolveAspectRatio(size);
    const title = [...text].slice(0, 80).join('');
    const created = await this.trpc('conversations.create', { title, modelId: upstreamModel });
    const conversationId = created?.id ?? created?.conversation?.id;
    if (typeof conversationId !== 'string' || !conversationId) {
      throw new LabsError(502, 'invalid_conversation_response', 'MAI Labs did not return a conversation id');
    }

    const editing = images.length > 0;
    const initInput = {
      conversationId,
      text,
      modelId: upstreamModel,
      lastMessageId: null,
      ...(editing ? { images: images.map(validateImage) } : {}),
    };
    const initialized = await this.trpc(
      editing ? 'conversations.addImagePromptAndInitResponse' : 'conversations.addPromptAndInitResponse',
      initInput,
    );
    const pendingModelMessageId = initialized?.modelMessage?.id;
    if (typeof pendingModelMessageId !== 'string' || !pendingModelMessageId) {
      throw new LabsError(502, 'invalid_message_response', 'MAI Labs did not return a pending model message id');
    }

    const streamBody = {
      conversationId,
      modelId: upstreamModel,
      pendingModelMessageId,
      ...(editing ? {} : { generateImage: true, isFirstMessage: true }),
      ...(aspectRatio ? { aspectRatio } : {}),
      userLocation: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
    };
    const { response } = await this.request('/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', traceparent: traceparent() },
      body: JSON.stringify(streamBody),
    });
    if (!response.ok) {
      const textBody = await response.text();
      let payload;
      try { payload = JSON.parse(textBody); } catch { payload = { error: cleanText(textBody) }; }
      throw mapHttpError(response, payload, 'image generation');
    }
    if (!response.body) throw new LabsError(502, 'empty_stream', 'MAI Labs returned an empty response stream');

    const imagesFound = [];
    const seen = new Set();
    let requestId = response.headers.get('x-request-id') || undefined;
    let buffer = '';
    const decoder = new TextDecoder();
    let finished = false;

    const consume = (line) => {
      const trimmed = line.trimEnd();
      if (!/^data:/i.test(trimmed)) return;
      const data = trimmed.slice(5).trimStart();
      if (!data) return;
      if (data === '[DONE]') { finished = true; return; }
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event.error) {
        const rawStatus = event.status ?? event.error?.status ?? 502;
        const status = Number(rawStatus) || 502;
        if (status === 451) throw biometricNotice(responseMessage(event.error ?? event));
        throw new LabsError(status === 401 ? 401 : status === 403 ? 403 : status === 429 ? 429 : 502,
          event.code || 'labs_stream_error', responseMessage(event) || 'MAI Labs stream returned an error');
      }
      requestId ||= event.requestId || event.request_id || event.latestRequestId || undefined;
      for (const image of Array.isArray(event.images) ? event.images : []) {
        const candidate = typeof image === 'string'
          ? image
          : typeof image?.image_url === 'string'
            ? image.image_url
            : image?.image_url?.url ?? image?.url;
        if (typeof candidate !== 'string' || !candidate || seen.has(candidate)) continue;
        seen.add(candidate);
        imagesFound.push({ url: new URL(candidate, this.baseURL).href });
      }
    };

    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) consume(line);
    }
    buffer += decoder.decode();
    if (buffer) consume(buffer);
    if (!imagesFound.length) {
      throw new LabsError(502, finished ? 'no_images_returned' : 'incomplete_stream',
        finished ? 'MAI Labs completed without returning an image' : 'MAI Labs stream ended without an image');
    }
    const selected = imagesFound.slice(0, n);
    const sharedImages = [];
    for (let index = 0; index < selected.length; index += 1) {
      sharedImages.push({ url: await this.shareImage(pendingModelMessageId, index) });
    }
    return {
      images: sharedImages,
      model: canonicalModel(upstreamModel),
      ...(requestId ? { requestId } : {}),
    };
  }

  async generateVoice({ prompt, voice, style, model }) {
    if (!this.authenticated()) {
      throw new LabsError(401, 'authentication_required',
        'MAI Labs requires sign-in. Set LABS_COOKIE from an authenticated labs.microsoft.ai browser session.');
    }
    const text = String(prompt ?? '').trim();
    if (!text) throw new LabsError(400, 'invalid_prompt', 'prompt must not be empty');
    if ([...text].length > 32_000) throw new LabsError(400, 'invalid_prompt', 'prompt exceeds 32000 characters');
    const tagged = buildVoicePrompt(text, voice, style);
    const upstreamModel = resolveModel(
      model === undefined || model === null || String(model).trim() === '' ? DEFAULT_VOICE_MODEL : model,
    );
    const title = [...text].slice(0, 80).join('');
    const created = await this.trpc('conversations.create', { title, modelId: upstreamModel });
    const conversationId = created?.id ?? created?.conversation?.id;
    if (typeof conversationId !== 'string' || !conversationId) {
      throw new LabsError(502, 'invalid_conversation_response', 'MAI Labs did not return a conversation id');
    }

    const initialized = await this.trpc('conversations.addPromptAndInitResponse', {
      conversationId,
      text: tagged,
      modelId: upstreamModel,
      lastMessageId: null,
    });
    const pendingModelMessageId = initialized?.modelMessage?.id;
    if (typeof pendingModelMessageId !== 'string' || !pendingModelMessageId) {
      throw new LabsError(502, 'invalid_message_response', 'MAI Labs did not return a pending model message id');
    }

    const streamBody = {
      conversationId,
      modelId: upstreamModel,
      pendingModelMessageId,
      generateImage: false,
      isFirstMessage: true,
      userLocation: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
    };
    const { response } = await this.request('/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', traceparent: traceparent() },
      body: JSON.stringify(streamBody),
    });
    if (!response.ok) {
      const textBody = await response.text();
      let payload;
      try { payload = JSON.parse(textBody); } catch { payload = { error: cleanText(textBody) }; }
      throw mapHttpError(response, payload, 'voice generation');
    }
    if (!response.body) throw new LabsError(502, 'empty_stream', 'MAI Labs returned an empty response stream');

    const audioFound = [];
    const seen = new Set();
    let requestId = response.headers.get('x-request-id') || undefined;
    let buffer = '';
    const decoder = new TextDecoder();
    let finished = false;

    const collectAudio = (audio) => {
      if (!audio || typeof audio !== 'object') return;
      const type = typeof audio.type === 'string' ? audio.type.toLowerCase() : '';
      const candidate = type === 'url' ? audio.url : audio.content ?? audio.url ?? audio.data;
      if (typeof candidate !== 'string') return;
      const trimmed = candidate.trim();
      if (!trimmed) return;
      const resolved = type === 'url' || /^https?:\/\//i.test(trimmed)
        ? new URL(trimmed, this.baseURL).href
        : trimmed.startsWith('data:')
          ? trimmed
          : 'data:' + (AUDIO_TYPES.has(type) ? type : 'audio/mpeg') + ';base64,' + trimmed.replace(/\s+/g, '');
      if (seen.has(resolved)) return;
      seen.add(resolved);
      audioFound.push({ url: resolved });
    };

    const consume = (line) => {
      const trimmedLine = line.trimEnd();
      if (!/^data:/i.test(trimmedLine)) return;
      const data = trimmedLine.slice(5).trimStart();
      if (!data) return;
      if (data === '[DONE]') { finished = true; return; }
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event.error) {
        const rawStatus = event.status ?? event.error?.status ?? 502;
        const status = Number(rawStatus) || 502;
        if (status === 451) throw biometricNotice(responseMessage(event.error ?? event));
        throw new LabsError(status === 401 ? 401 : status === 403 ? 403 : status === 429 ? 429 : 502,
          event.code || 'labs_stream_error', responseMessage(event) || 'MAI Labs stream returned an error');
      }
      requestId ||= event.requestId || event.request_id || event.latestRequestId || undefined;
      collectAudio(event.audio);
    };

    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) consume(line);
    }
    buffer += decoder.decode();
    if (buffer) consume(buffer);
    if (!audioFound.length) {
      throw new LabsError(502, finished ? 'no_audio_returned' : 'incomplete_stream',
        finished ? 'MAI Labs completed without returning audio' : 'MAI Labs stream ended without audio');
    }
    const sharedAudio = [];
    const sharedSeen = new Set();
    for (const audio of audioFound) {
      if (audio.url.startsWith('data:')) {
        sharedAudio.push(audio);
        continue;
      }
      const shared = await this.shareAudio(pendingModelMessageId);
      if (sharedSeen.has(shared.url)) continue;
      sharedSeen.add(shared.url);
      sharedAudio.push({ url: shared.url });
    }

    return {
      audio: sharedAudio,
      model: canonicalModel(upstreamModel),
      ...(requestId ? { requestId } : {}),
    };
  }

  async transcribe({ audio, model, diarize, hotwords, transcriptMode } = {}) {
    if (!this.authenticated()) {
      throw new LabsError(401, 'authentication_required',
        'MAI Labs requires sign-in. Set LABS_COOKIE from an authenticated labs.microsoft.ai browser session.');
    }
    if (!audio || !Buffer.isBuffer(audio.bytes) || audio.bytes.length === 0) {
      throw new LabsError(400, 'invalid_audio', 'audio.bytes must be a non-empty buffer');
    }
    if (audio.bytes.length > MAX_TRANSCRIBE_BYTES) {
      throw new LabsError(400, 'audio_too_large', 'Audio exceeds the 10 MiB transcription limit');
    }
    const declared = String(audio.mimeType ?? '').trim().toLowerCase();
    const detected = sniffAudio(audio.bytes);
    const mimeType = TRANSCRIBE_TYPES.has(declared) ? declared : TRANSCRIBE_TYPES.has(detected) ? detected : '';
    if (!mimeType) {
      throw new LabsError(400, 'invalid_audio_type',
        'Transcription only supports MP3 or WAV audio (audio/mpeg, audio/mp3, audio/wav, audio/x-wav)');
    }
    const fileName = String(audio.fileName ?? '').trim() || (mimeType === 'audio/mpeg' ? 'audio.mp3' : 'audio.wav');
    const upstreamModel = resolveModel(
      model === undefined || model === null || String(model).trim() === '' ? DEFAULT_TRANSCRIBE_MODEL : model,
    );

    const title = 'Audio transcription - ' + new Date().toLocaleDateString('en-US');
    const created = await this.trpc('conversations.create', { title, modelId: upstreamModel });
    const conversationId = created?.id ?? created?.conversation?.id;
    if (typeof conversationId !== 'string' || !conversationId) {
      throw new LabsError(502, 'invalid_conversation_response', 'MAI Labs did not return a conversation id');
    }

    const initialized = await this.trpc('conversations.addAudioPromptAndInitResponse', {
      conversationId,
      modelId: upstreamModel,
      audioBase64: audio.bytes.toString('base64'),
      audioMimeType: mimeType,
      audioFileName: fileName,
      lastMessageId: null,
    });
    const pendingModelMessageId = initialized?.modelMessage?.id ?? initialized?.model_message?.id;
    if (typeof pendingModelMessageId !== 'string' || !pendingModelMessageId) {
      throw new LabsError(502, 'invalid_stream_response', 'MAI Labs did not return a pending model message');
    }

    const transcribeOptions = {};
    if (diarize === true) transcribeOptions.diarize = true;
    const hotwordText = String(hotwords ?? '').trim();
    if (hotwordText !== '') transcribeOptions.hotwords = [...hotwordText].slice(0, 1000).join('');
    const modeText = String(transcriptMode ?? '').trim().toLowerCase();
    if (modeText === 'verbatim' || modeText === 'clean') transcribeOptions.transcriptMode = modeText;

    const streamBody = {
      conversationId,
      modelId: upstreamModel,
      pendingModelMessageId,
      isFirstMessage: true,
      ...(Object.keys(transcribeOptions).length ? { transcribeOptions } : {}),
    };

    const { response } = await this.request('/api/chat/stream', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        traceparent: traceparent(),
      },
      body: JSON.stringify(streamBody),
    });
    if (!response.ok) {
      const textBody = await response.text();
      let payload;
      try { payload = JSON.parse(textBody); } catch { payload = { error: cleanText(textBody) }; }
      throw mapHttpError(response, payload, 'transcription stream');
    }
    if (!response.body) throw new LabsError(502, 'empty_stream', 'MAI Labs returned an empty response stream');

    let text = '';
    let segments;
    let richTranscription;
    let citations;
    let requestId;
    let finished = false;
    const decoder = new TextDecoder();
    let buffer = '';
    const consume = (line) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') {
        finished = true;
        return;
      }
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event.error) {
        const rawStatus = event.status ?? event.error?.status ?? 502;
        const status = Number(rawStatus) || 502;
        if (status === 451) throw biometricNotice(responseMessage(event.error ?? event));
        throw new LabsError(status === 401 ? 401 : status === 403 ? 403 : status === 429 ? 429 : 502,
          event.code || 'labs_stream_error', responseMessage(event) || 'MAI Labs stream returned an error');
      }
      requestId ||= event.requestId || event.request_id || event.latestRequestId || undefined;
      if (Array.isArray(event.transcription_segments)) segments = event.transcription_segments;
      if (event.rich_transcription && typeof event.rich_transcription === 'object') richTranscription = event.rich_transcription;
      if (event.citations) citations = event.citations;
      if (Array.isArray(event.choices)) {
        const choice = event.choices[0] ?? {};
        const delta = choice.delta?.content;
        if (typeof delta === 'string' && delta) text += delta;
        const annotations = choice.delta?.annotations;
        if (Array.isArray(annotations) && annotations.length) citations = annotations;
        if (choice.finish_reason) finished = true;
        return;
      }
      if (typeof event.delta === 'string') {
        text += event.delta;
        if (event.finish_reason) finished = true;
      }
    };

    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) consume(line);
    }
    buffer += decoder.decode();
    if (buffer) consume(buffer);

    const finalText = text.trim();
    if (!finalText && !segments) {
      throw new LabsError(502, finished ? 'no_transcript_returned' : 'incomplete_stream',
        finished ? 'MAI Labs completed without returning a transcript' : 'MAI Labs stream ended without a transcript');
    }
    return {
      text: finalText,
      ...(segments ? { segments } : {}),
      ...(richTranscription ? { richTranscription } : {}),
      ...(citations ? { citations } : {}),
      model: canonicalModel(upstreamModel),
      ...(requestId ? { requestId } : {}),
    };
  }

  async download(value) {
    if (typeof value !== 'string' || !value) throw new LabsError(502, 'invalid_image_url', 'Image URL is empty');
    if (value.startsWith('data:')) {
      const match = /^data:(image\/[a-z0-9.+-]+)?;base64,([a-z0-9+/=\s]+)$/i.exec(value);
      if (!match) throw new LabsError(502, 'invalid_image_url', 'Unsupported image data URL');
      const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
      return { bytes, contentType: match[1] || sniffImage(bytes) || 'image/png' };
    }
    const { response } = await this.request(value, { headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,*/*' } }, { download: true });
    if (!response.ok) {
      const payload = { error: cleanText(await response.text()) };
      throw mapHttpError(response, payload, 'image download');
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_DOWNLOAD_BYTES) throw new LabsError(502, 'image_too_large', 'Generated image exceeds 25 MiB');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_DOWNLOAD_BYTES) throw new LabsError(502, 'image_too_large', 'Generated image is empty or exceeds 25 MiB');
    const detected = sniffImage(bytes);
    const declared = String(response.headers.get('content-type') || '').split(';', 1)[0].toLowerCase();
    if (!declared.startsWith('image/') && !detected) {
      throw new LabsError(502, 'invalid_image_content', 'Image endpoint did not return image data');
    }
    return { bytes, contentType: detected || declared };
  }

  async downloadAudio(value) {
    if (typeof value !== 'string' || !value) throw new LabsError(502, 'invalid_audio_url', 'Audio URL is empty');
    if (value.startsWith('data:')) {
      const comma = value.indexOf(',');
      if (comma === -1) throw new LabsError(502, 'invalid_audio_url', 'Unsupported audio data URL');
      const metadata = value.slice(5, comma).split(';');
      const declared = metadata.shift().toLowerCase();
      const isBase64 = metadata.at(-1)?.toLowerCase() === 'base64';
      const encoded = value.slice(comma + 1);
      const bytes = isBase64
        ? Buffer.from(encoded.replace(/\s+/g, ''), 'base64')
        : Buffer.from(decodeURIComponent(encoded), 'utf8');
      if (bytes.length === 0) throw new LabsError(502, 'invalid_audio_content', 'Audio data URL is empty');
      if (bytes.length > MAX_AUDIO_DOWNLOAD_BYTES) {
        throw new LabsError(502, 'audio_too_large', 'Generated audio exceeds 50 MiB');
      }
      const detected = sniffAudio(bytes);
      if (!AUDIO_TYPES.has(declared) && !detected) {
        throw new LabsError(502, 'invalid_audio_content', 'Audio data URL did not contain audio data');
      }
      return { bytes, contentType: detected || (AUDIO_TYPES.has(declared) ? declared : 'audio/mpeg') };
    }

    const { response } = await this.request(value, {
      headers: { accept: 'audio/mpeg,audio/wav,audio/ogg,audio/aac,audio/flac,audio/webm,*/*' },
    }, { download: true });
    if (!response.ok) {
      const payload = { error: cleanText(await response.text()) };
      throw mapHttpError(response, payload, 'audio download');
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_AUDIO_DOWNLOAD_BYTES) throw new LabsError(502, 'audio_too_large', 'Generated audio exceeds 50 MiB');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_AUDIO_DOWNLOAD_BYTES) {
      throw new LabsError(502, 'audio_too_large', 'Generated audio is empty or exceeds 50 MiB');
    }
    const detected = sniffAudio(bytes);
    const declared = String(response.headers.get('content-type') || '').split(';', 1)[0].toLowerCase();
    if (!AUDIO_TYPES.has(declared) && !detected) {
      throw new LabsError(502, 'invalid_audio_content', 'Audio endpoint did not return audio data');
    }
    return { bytes, contentType: detected || (AUDIO_TYPES.has(declared) ? declared : 'audio/mpeg') };
  }
}
