import http from 'node:http';

import {
  DEFAULT_MODEL,
  DEFAULT_TRANSCRIBE_MODEL,
  DEFAULT_VOICE_MODEL,
  models as registryModels,
  isTranscribeModel,
  isVoiceModel,
  normalizeModel,
  resolveModel,
} from './models.js';
import {
  HttpError,
  apiKeyMatches,
  readJsonObject,
  readMultipart,
  sendError,
  sendJson,
  setSecurityHeaders,
} from './http-utils.js';

import { cookieMetadata } from './session.js';
import { serveStudio } from './studio.js';

export { DEFAULT_MODEL, normalizeModel };

export function models() {
  return registryModels();
}

function badRequest(message, param, code = 'invalid_parameter') {
  return new HttpError(400, message, { param, code });
}

function selectedModel(value) {
  const candidate = value === undefined ? DEFAULT_MODEL : value;
  if (typeof candidate !== 'string' || candidate.trim() === '') {
    throw badRequest('model must be a non-empty string', 'model');
  }

  let resolved;
  try {
    resolved = resolveModel(candidate);
  } catch (error) {
    throw badRequest('Unknown or unsupported model', 'model', 'invalid_model');
  }
  const model = typeof resolved === 'string' ? resolved : resolved?.id;
  if (typeof model !== 'string' || model.length === 0) {
    throw badRequest('Unknown or unsupported model', 'model', 'invalid_model');
  }
  return model;
}

function commonParameters(input, multipart = false) {
  if (typeof input.prompt !== 'string' || input.prompt.trim() === '') {
    throw badRequest('prompt is required and must be a non-empty string', 'prompt', 'missing_prompt');
  }

  let n = 1;
  if (input.n !== undefined) {
    if (multipart) {
      if (typeof input.n !== 'string' || !/^[1-4]$/.test(input.n)) {
        throw badRequest('n must be an integer from 1 to 4', 'n');
      }
      n = Number(input.n);
    } else {
      if (!Number.isInteger(input.n) || input.n < 1 || input.n > 4) {
        throw badRequest('n must be an integer from 1 to 4', 'n');
      }
      n = input.n;
    }
  }

  let size;
  if (input.size !== undefined) {
    if (typeof input.size !== 'string' || input.size.trim() === '') {
      throw badRequest('size must be a non-empty string', 'size');
    }
    size = input.size.trim();
  }

  const responseFormat = input.response_format === undefined ? 'url' : input.response_format;
  if (responseFormat !== 'url' && responseFormat !== 'b64_json') {
    throw badRequest('response_format must be either url or b64_json', 'response_format');
  }

  return {
    prompt: input.prompt,
    model: selectedModel(input.model),
    n,
    size,
    responseFormat,
  };
}

const VOICE_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]*$/;

function voiceTag(value, param, fallback) {
  const candidate = String(value ?? fallback).trim();
  if (!candidate || !VOICE_TAG_PATTERN.test(candidate) || candidate.length > 64) {
    throw badRequest(param + ' must use letters, digits, spaces, underscores, or hyphens', param);
  }
  return candidate;
}

function selectedVoiceModel(value) {
  const candidate = value === undefined || value === null || String(value).trim() === ''
    ? DEFAULT_VOICE_MODEL
    : value;
  const model = selectedModel(candidate);
  if (!isVoiceModel(model)) {
    throw badRequest('/v1/audio/speech requires labs-mai-voice-2.1', 'model', 'invalid_model');
  }
  return model;
}

function speechParameters(input) {
  const source = input?.input !== undefined ? input.input : input?.text;
  if (typeof source !== 'string' || source.trim() === '') {
    throw badRequest('input is required and must be a non-empty string', 'input', 'missing_input');
  }
  const speechText = source.trim();
  if (speechText.length > 32_000) {
    throw badRequest('input exceeds 32000 characters', 'input');
  }

  const responseFormat = input?.response_format === undefined ? 'mp3' : input.response_format;
  if (!['mp3', 'url', 'b64_json'].includes(responseFormat)) {
    throw badRequest('response_format must be mp3, url, or b64_json', 'response_format');
  }

  return {
    input: speechText,
    model: selectedVoiceModel(input?.model),
    voice: voiceTag(input?.voice, 'voice', 'en-US-Harper'),
    style: voiceTag(input?.style, 'style', 'neutral'),
    responseFormat,
  };
}

const MAX_TRANSCRIBE_AUDIO_BYTES = 10 * 1024 * 1024;
const TRANSCRIBE_TYPES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav']);

// OpenAI Whisper client apps often hardcode their model name; accept the
// official OpenAI STT model ids as aliases so such clients work unchanged.
const OPENAI_TRANSCRIBE_ALIASES = new Map([
  ['whisper-1', DEFAULT_TRANSCRIBE_MODEL],
  ['gpt-4o-transcribe', DEFAULT_TRANSCRIBE_MODEL],
  ['gpt-4o-mini-transcribe', DEFAULT_TRANSCRIBE_MODEL],
]);

function selectedTranscribeModel(value) {
  let candidate = value === undefined || value === null || String(value).trim() === ''
    ? DEFAULT_TRANSCRIBE_MODEL
    : value;
  const openaiAlias = OPENAI_TRANSCRIBE_ALIASES.get(String(candidate).trim().toLowerCase());
  if (openaiAlias) candidate = openaiAlias;
  const model = selectedModel(candidate);
  if (!isTranscribeModel(model)) {
    throw badRequest('/v1/audio/transcriptions requires labs-mai-transcribe-2.5', 'model', 'invalid_model');
  }
  return model;
}

function sniffTranscribeType(bytes) {
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WAVE') {
    return 'audio/wav';
  }
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([0x49, 0x44, 0x33]))) return 'audio/mpeg';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  return '';
}

function decodeBase64Audio(value) {
  const compact = value.replace(/[\t\n\r ]/g, '');
  const valid = compact.length > 0
    && compact.length % 4 === 0
    && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(compact);
  if (!valid) throw badRequest('file contains invalid base64 data', 'file', 'invalid_audio');
  return Buffer.from(compact, 'base64');
}

function resolveAudioFile(bytes, contentType, filename) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw badRequest('file must contain audio data', 'file', 'missing_file');
  }
  if (bytes.length > MAX_TRANSCRIBE_AUDIO_BYTES) {
    throw badRequest('file exceeds the 10 MiB limit for transcription', 'file', 'audio_too_large');
  }
  const declared = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  const detected = sniffTranscribeType(bytes);
  const mimeType = TRANSCRIBE_TYPES.has(declared) ? declared : detected;
  if (!mimeType) {
    throw badRequest('file must be an MP3 or WAV audio file (audio/mpeg or audio/wav)', 'file', 'invalid_audio_type');
  }
  const base = String(filename ?? '').split('/').pop().trim().slice(0, 120);
  const fileName = base !== '' ? base : 'audio.' + (mimeType === 'audio/wav' ? 'wav' : 'mp3');
  return { bytes, mimeType, fileName };
}

function decodeJsonAudio(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest('file must be a data URL or base64 string', 'file', 'invalid_audio');
  }
  const input = value.trim();
  if (!/^data:/i.test(input)) {
    return resolveAudioFile(decodeBase64Audio(input), '', '');
  }
  const comma = input.indexOf(',');
  if (comma === -1) throw badRequest('file contains an invalid data URL', 'file', 'invalid_audio');
  const metadata = input.slice(5, comma).split(';');
  const contentType = metadata.shift().toLowerCase();
  if (!/^audio\/[a-z0-9!#$&^_.+-]+$/i.test(contentType)) {
    throw badRequest('Data URL audio content type must be audio/*', 'file', 'invalid_audio');
  }
  const isBase64 = metadata.at(-1)?.toLowerCase() === 'base64';
  if (!isBase64) throw badRequest('file data URL must be base64 encoded', 'file', 'invalid_audio');
  return resolveAudioFile(decodeBase64Audio(input.slice(comma + 1)), contentType, '');
}

function transcriptModeValue(value) {
  if (value === undefined || value === null || String(value).trim() === '') return undefined;
  const mode = String(value).trim().toLowerCase();
  if (mode !== 'verbatim' && mode !== 'clean') {
    throw badRequest("transcript_mode must be 'verbatim' or 'clean'", 'transcript_mode');
  }
  return mode;
}

function booleanField(value, param) {
  if (value === undefined || value === null || value === '') return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  throw badRequest(param + ' must be a boolean', param);
}

function transcribeParameters(input, resolvedAudio) {
  let audio;
  if (resolvedAudio) {
    audio = resolvedAudio;
  } else {
    audio = decodeJsonAudio(input?.file ?? input?.audio);
    const name = typeof input?.file_name === 'string' ? input.file_name.trim() : '';
    if (name !== '') audio = resolveAudioFile(audio.bytes, audio.mimeType, name);
  }
  const mode = transcriptModeValue(input?.transcript_mode ?? input?.transcriptMode);
  let hotwords;
  const hotwordsRaw = input?.hotwords;
  if (hotwordsRaw !== undefined && hotwordsRaw !== null && String(hotwordsRaw).trim() !== '') {
    hotwords = String(hotwordsRaw).trim();
    if ([...hotwords].length > 1000) throw badRequest('hotwords exceeds 1000 characters', 'hotwords');
  }
  const responseFormat = input?.response_format === undefined ? 'json' : input.response_format;
  if (!['json', 'verbose_json', 'text'].includes(responseFormat)) {
    throw badRequest('response_format must be json, verbose_json, or text', 'response_format');
  }
  return {
    audio,
    model: selectedTranscribeModel(input?.model),
    diarize: booleanField(input?.diarize ?? input?.diarization, 'diarize'),
    ...(hotwords ? { hotwords } : {}),
    ...(mode ? { transcriptMode: mode } : {}),
    responseFormat,
  };
}

function transcribeMultipartParameters(parts) {
  const fields = {};
  const scalarFields = new Set(['model', 'diarize', 'diarization', 'hotwords', 'transcript_mode', 'response_format']);
  let audio;
  for (const part of parts) {
    if (part.name === 'file' || part.hasFilename) {
      if (audio) throw badRequest('Multipart file field must not be repeated', part.name);
      audio = resolveAudioFile(Buffer.from(part.data), part.contentType, part.filename);
      continue;
    }
    if (!scalarFields.has(part.name)) continue;
    if (Object.hasOwn(fields, part.name)) {
      throw badRequest('Multipart field must not be repeated: ' + part.name, part.name);
    }
    fields[part.name] = part.data.toString('utf8');
  }
  if (!audio) throw badRequest('A file part is required for transcription', 'file', 'missing_file');
  return transcribeParameters(fields, audio);
}

async function upstreamTranscribe(client, parameters) {
  if (typeof client.transcribe !== 'function') {
    throw new HttpError(501, 'Transcription support is not available in this gateway client', {
      type: 'upstream_error',
      code: 'transcribe_support_unavailable',
    });
  }

  let result;
  try {
    result = await client.transcribe({
      audio: parameters.audio,
      model: parameters.model,
      diarize: parameters.diarize,
      hotwords: parameters.hotwords,
      transcriptMode: parameters.transcriptMode,
    });
  } catch (error) {
    asUpstreamHttpError(error, 'Transcription request failed', 'upstream_transcribe_failed');
  }

  if (!result || typeof result.text !== 'string') {
    throw new HttpError(502, 'Transcription service returned an invalid result', {
      type: 'upstream_error',
      code: 'invalid_upstream_response',
    });
  }

  let responseModel = result.model ?? parameters.model;
  try {
    responseModel = normalizeModel(responseModel);
  } catch {
    // Preserve a client-supplied model label if it is outside the local registry.
  }

  const response = { text: result.text, model: responseModel };
  if (parameters.responseFormat === 'verbose_json') {
    if (Array.isArray(result.segments) && result.segments.length > 0) response.segments = result.segments;
    if (result.richTranscription && typeof result.richTranscription === 'object') {
      response.rich_transcription = result.richTranscription;
    }
    if (Array.isArray(result.citations) && result.citations.length > 0) response.citations = result.citations;
  }
  if (result.requestId !== undefined) response.request_id = result.requestId;
  return response;
}

function audioFormatName(contentType) {
  const value = String(contentType || '').split(';', 1)[0].toLowerCase();
  if (value === 'audio/wav' || value === 'audio/x-wav' || value === 'audio/wave') return 'wav';
  if (value === 'audio/mpeg' || value === 'audio/mp3') return 'mp3';
  if (value === 'audio/ogg' || value === 'audio/oga') return 'ogg';
  if (value === 'audio/aac') return 'aac';
  if (value === 'audio/mp4' || value === 'audio/m4a') return 'm4a';
  if (value === 'audio/flac') return 'flac';
  if (value === 'audio/webm') return 'webm';
  return value.startsWith('audio/') ? value.slice(6) : 'audio';
}

async function upstreamSpeech(client, parameters) {
  if (typeof client.generateVoice !== 'function' || typeof client.downloadAudio !== 'function') {
    throw new HttpError(501, 'Voice support is not available in this gateway client', {
      type: 'upstream_error',
      code: 'voice_support_unavailable',
    });
  }

  let result;
  try {
    result = await client.generateVoice({
      prompt: parameters.input,
      model: parameters.model,
      voice: parameters.voice,
      style: parameters.style,
    });
  } catch (error) {
    asUpstreamHttpError(error, 'Voice generation request failed', 'upstream_generate_failed');
  }

  if (!result || !Array.isArray(result.audio) || result.audio.length === 0) {
    throw new HttpError(502, 'Voice service returned an invalid audio list', {
      type: 'upstream_error',
      code: 'invalid_upstream_response',
    });
  }
  const upstreamAudio = result.audio;
  for (const audio of upstreamAudio) {
    if (!audio || typeof audio.url !== 'string' || audio.url.length === 0) {
      throw new HttpError(502, 'Voice service returned an invalid audio URL', {
        type: 'upstream_error',
        code: 'invalid_upstream_response',
      });
    }
  }

  let data;
  if (parameters.responseFormat === 'url') {
    data = upstreamAudio.map((audio) => ({ url: audio.url }));
  } else {
    try {
      data = await Promise.all(upstreamAudio.map(async (audio) => {
        const downloaded = await client.downloadAudio(audio.url);
        if (!downloaded || !Buffer.isBuffer(downloaded.bytes)) {
          throw new TypeError('downloadAudio() must return a Buffer');
        }
        return {
          b64_json: downloaded.bytes.toString('base64'),
          format: audioFormatName(downloaded.contentType),
          content_type: downloaded.contentType,
        };
      }));
    } catch (error) {
      asUpstreamHttpError(error, 'Failed to download generated audio data', 'upstream_download_failed');
    }
  }

  let responseModel = result.model ?? parameters.model;
  try {
    responseModel = normalizeModel(responseModel);
  } catch {
    // Preserve a client-supplied model label if it is outside the local registry.
  }

  const response = {
    created: Math.floor(Date.now() / 1000),
    data,
    model: responseModel,
    voice: parameters.voice,
    style: parameters.style,
  };
  if (result.requestId !== undefined) response.request_id = result.requestId;
  return response;
}

function decodeBase64(value) {
  const compact = value.replace(/[\t\n\r ]/g, '');
  const valid = compact.length > 0
    && compact.length % 4 === 0
    && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(compact);
  if (!valid) throw badRequest('image contains invalid base64 data', 'image', 'invalid_image');
  return Buffer.from(compact, 'base64');
}

function percentDecodedBytes(value) {
  const output = Buffer.alloc(Buffer.byteLength(value, 'utf8'));
  let offset = 0;

  for (let index = 0; index < value.length;) {
    if (value[index] === '%') {
      const hex = value.slice(index + 1, index + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
        throw badRequest('image contains an invalid data URL', 'image', 'invalid_image');
      }
      output[offset] = Number.parseInt(hex, 16);
      offset += 1;
      index += 3;
      continue;
    }

    const character = String.fromCodePoint(value.codePointAt(index));
    offset += output.write(character, offset, 'utf8');
    index += character.length;
  }
  return output.subarray(0, offset);
}

function sniffImageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) {
    return 'image/gif';
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return 'application/octet-stream';
}

function decodeJsonImage(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest('Each image must be a data URL or base64 string', 'image', 'invalid_image');
  }
  const input = value.trim();
  if (!/^data:/i.test(input)) {
    const bytes = decodeBase64(input);
    return { bytes, contentType: sniffImageType(bytes) };
  }

  const comma = input.indexOf(',');
  if (comma === -1) {
    throw badRequest('image contains an invalid data URL', 'image', 'invalid_image');
  }
  const metadata = input.slice(5, comma).split(';');
  const contentType = metadata.shift().toLowerCase();
  if (!/^image\/[a-z0-9!#$&^_.+-]+$/i.test(contentType)) {
    throw badRequest('Data URL image content type must be image/*', 'image', 'invalid_image');
  }

  const isBase64 = metadata.at(-1)?.toLowerCase() === 'base64';
  const bytes = isBase64
    ? decodeBase64(input.slice(comma + 1))
    : percentDecodedBytes(input.slice(comma + 1));
  if (bytes.length === 0) {
    throw badRequest('image data must not be empty', 'image', 'invalid_image');
  }
  return { bytes, contentType };
}

function jsonImages(value) {
  if (value === undefined) return [];
  const values = Array.isArray(value) ? value : [value];
  if (values.length === 0 || values.length > 4) {
    throw badRequest('image must contain between 1 and 4 images', 'image', 'invalid_image_count');
  }
  return values.map(decodeJsonImage);
}

function multipartParameters(parts) {
  const fields = {};
  const images = [];
  const scalarFields = new Set(['prompt', 'model', 'n', 'size', 'response_format']);

  for (const part of parts) {
    if (part.name === 'image' || part.name === 'image[]') {
      if (part.data.length === 0) {
        throw badRequest('Uploaded images must not be empty', 'image', 'invalid_image');
      }
      const contentType = part.contentType ?? 'application/octet-stream';
      if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
        throw badRequest('Uploaded image content type must be image/*', 'image', 'invalid_image');
      }
      images.push({
        bytes: Buffer.from(part.data),
        contentType,
        ...(part.filename ? { filename: part.filename } : {}),
      });
      if (images.length > 4) {
        throw badRequest('A maximum of 4 images is allowed', 'image', 'invalid_image_count');
      }
      continue;
    }

    if (part.hasFilename) {
      throw badRequest('Unsupported multipart file field: ' + part.name, part.name);
    }
    if (!scalarFields.has(part.name)) continue;
    if (Object.hasOwn(fields, part.name)) {
      throw badRequest('Multipart field must not be repeated: ' + part.name, part.name);
    }
    fields[part.name] = part.data.toString('utf8');
  }

  return { fields, images };
}

function modelList() {
  const listed = models();
  const entries = Array.isArray(listed) ? listed : listed?.data;
  if (!Array.isArray(entries)) throw new TypeError('models() must return an array or an OpenAI list');

  return {
    object: 'list',
    data: entries.map((entry) => {
      if (typeof entry === 'string') {
        return { id: entry, object: 'model', created: 0, owned_by: 'labs' };
      }
      if (entry && typeof entry.id === 'string') {
        return { object: 'model', created: 0, owned_by: 'labs', ...entry };
      }
      throw new TypeError('Model registry entries must be IDs or model objects');
    }),
  };
}

function asUpstreamHttpError(error, fallbackMessage, fallbackCode) {
  const status = Number(error?.status);
  if (Number.isInteger(status) && status >= 400 && status <= 599) {
    throw new HttpError(status, error.message || fallbackMessage, {
      type: error.type || 'upstream_error',
      code: error.code || fallbackCode,
      headers: error.headers || {},
      cause: error,
    });
  }
  throw new HttpError(502, fallbackMessage, {
    type: 'upstream_error',
    code: fallbackCode,
    cause: error,
  });
}

async function upstreamImages(client, parameters) {
  let result;
  try {
    result = await client.generate({
      prompt: parameters.prompt,
      model: parameters.model,
      n: parameters.n,
      size: parameters.size,
      images: parameters.images,
    });
  } catch (error) {
    asUpstreamHttpError(error, 'Image generation request failed', 'upstream_generate_failed');
  }

  if (!result || !Array.isArray(result.images) || result.images.length === 0) {
    throw new HttpError(502, 'Image service returned an invalid image list', {
      type: 'upstream_error',
      code: 'invalid_upstream_response',
    });
  }
  const upstreamImages = result.images.slice(0, parameters.n);
  for (const image of upstreamImages) {
    if (!image || typeof image.url !== 'string' || image.url.length === 0) {
      throw new HttpError(502, 'Image service returned an invalid image URL', {
        type: 'upstream_error',
        code: 'invalid_upstream_response',
      });
    }
  }

  let data;
  if (parameters.responseFormat === 'b64_json') {
    try {
      data = await Promise.all(upstreamImages.map(async (image) => {
        const downloaded = await client.download(image.url);
        if (!downloaded || !Buffer.isBuffer(downloaded.bytes)) {
          throw new TypeError('download() must return a Buffer');
        }
        return { b64_json: downloaded.bytes.toString('base64') };
      }));
    } catch (error) {
      asUpstreamHttpError(error, 'Failed to download generated image data', 'upstream_download_failed');
    }
  } else {
    data = upstreamImages.map((image) => ({ url: image.url }));
  }

  let responseModel = result.model ?? parameters.model;
  try {
    responseModel = normalizeModel(responseModel);
  } catch {
    // Preserve a client-supplied model label if it is outside the local registry.
  }

  const response = {
    created: Math.floor(Date.now() / 1000),
    data,
    model: responseModel,
  };
  if (result.requestId !== undefined) response.request_id = result.requestId;
  return response;
}

function authorize(req, expectedApiKey) {
  if (!expectedApiKey) return;
  const header = req.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer[\t ]+([^\t\s]+)[\t ]*$/i.exec(header) : null;
  if (apiKeyMatches(match?.[1] ?? '', expectedApiKey)) return;

  throw new HttpError(401, 'Invalid or missing API key', {
    type: 'authentication_error',
    code: 'invalid_api_key',
    headers: { 'WWW-Authenticate': 'Bearer realm="labs-image-proxy"' },
  });
}

async function handleRequest(req, res, client, expectedApiKey, session) {
  let pathname;
  try {
    pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  } catch {
    throw badRequest('Invalid request URL', null, 'invalid_url');
  }

  if (pathname === '/healthz') {
    if (req.method !== 'GET') {
      throw new HttpError(405, 'Method not allowed', {
        code: 'method_not_allowed',
        headers: { Allow: 'GET' },
      });
    }
    sendJson(res, 200, {
      status: 'ok',
      runtime: process.version,
      session: {
        cookie_configured: Boolean(client.authenticated()),
        ...(session ? session.snapshot() : {}),
      },
    });
    return;
  }

  if (await serveStudio(req, res, pathname)) return;

  authorize(req, expectedApiKey);

  if (pathname === '/session') {
    if (req.method !== 'GET') {
      throw new HttpError(405, 'Method not allowed', {
        code: 'method_not_allowed',
        headers: { Allow: 'GET' },
      });
    }
    if (!session) {
      throw new HttpError(501, 'Session maintenance is not running', { code: 'session_unavailable' });
    }
    sendJson(res, 200, { session: session.snapshot(), cookie: cookieMetadata(client.cookie ?? '') });
    return;
  }

  if (pathname === '/session/refresh') {
    if (req.method !== 'POST') {
      throw new HttpError(405, 'Method not allowed', {
        code: 'method_not_allowed',
        headers: { Allow: 'POST' },
      });
    }
    if (!session) {
      throw new HttpError(501, 'Session maintenance is not running', { code: 'session_unavailable' });
    }
    const body = await readJsonObject(req);
    const cookie = typeof body.cookie === 'string' ? body.cookie : '';
    if (!cookie.trim()) throw badRequest('cookie must be a non-empty string', 'cookie');
    if (body.persist !== undefined && typeof body.persist !== 'boolean') {
      throw badRequest('persist must be a boolean', 'persist');
    }
    const applied = await session.applyCookie(cookie, { source: typeof body.source === 'string' ? body.source : 'http', persist: body.persist });
    // Probe right away so the caller learns whether the new cookie is alive
    // instead of waiting for the next keep-alive tick.
    let snapshot = session.snapshot();
    if (typeof session.probeOnce === 'function') {
      try {
        snapshot = await session.probeOnce();
      } catch {
        snapshot = session.snapshot();
      }
    }
    sendJson(res, 200, { session: snapshot, cookie: cookieMetadata(client.cookie ?? ''), applied });
    return;
  }

  const allowedMethod = pathname === '/v1/models' ? 'GET'
    : ['/v1/images/generations', '/v1/images/edits', '/v1/audio/speech', '/v1/audio/transcriptions'].includes(pathname) ? 'POST'
      : null;
  if (!allowedMethod) {
    throw new HttpError(404, 'Not found', { code: 'not_found' });
  }
  if (req.method !== allowedMethod) {
    throw new HttpError(405, 'Method not allowed', {
      code: 'method_not_allowed',
      headers: { Allow: allowedMethod },
    });
  }

  if (pathname === '/v1/models') {
    sendJson(res, 200, modelList());
    return;
  }

  if (pathname === '/v1/audio/speech') {
    const input = await readJsonObject(req);
    const parameters = speechParameters(input);
    sendJson(res, 200, await upstreamSpeech(client, parameters));
    return;
  }

  if (pathname === '/v1/audio/transcriptions') {
    const contentType = (req.headers['content-type'] ?? '').toLowerCase();
    const parameters = contentType.startsWith('multipart/form-data')
      ? transcribeMultipartParameters(await readMultipart(req))
      : transcribeParameters(await readJsonObject(req));
    const result = await upstreamTranscribe(client, parameters);
    if (parameters.responseFormat === 'text') {
      const body = Buffer.from(result.text, 'utf8');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-length': body.length });
      res.end(body);
      return;
    }
    sendJson(res, 200, result);
    return;
  }

  let parameters;
  if (pathname === '/v1/images/generations') {
    const input = await readJsonObject(req);
    parameters = { ...commonParameters(input), images: [] };
  } else if ((req.headers['content-type'] ?? '').toLowerCase().startsWith('multipart/form-data')) {
    const { fields, images } = multipartParameters(await readMultipart(req));
    if (images.length === 0) {
      throw badRequest('At least one image is required for edits', 'image', 'missing_image');
    }
    parameters = { ...commonParameters(fields, true), images };
  } else {
    const input = await readJsonObject(req);
    const images = jsonImages(input.image);
    if (images.length === 0) {
      throw badRequest('At least one image is required for edits', 'image', 'missing_image');
    }
    parameters = { ...commonParameters(input), images };
  }

  sendJson(res, 200, await upstreamImages(client, parameters));
}

export function createGateway({ client, apiKey = process.env.PROXY_API_KEY ?? '', session } = {}) {
  if (!client || typeof client.generate !== 'function'
      || typeof client.download !== 'function' || typeof client.authenticated !== 'function') {
    throw new TypeError('client must implement generate(), download(), and authenticated()');
  }
  if (typeof apiKey !== 'string') throw new TypeError('apiKey must be a string');

  const server = http.createServer((req, res) => {
    setSecurityHeaders(res);
    handleRequest(req, res, client, apiKey, session).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendError(res, error);
    });
  });

  server.on('clientError', (error, socket) => {
    if (!socket.writable) return;
    const status = error.code === 'HPE_HEADER_OVERFLOW' ? 431 : 400;
    const body = JSON.stringify({
      error: {
        message: 'Malformed HTTP request',
        type: 'invalid_request_error',
        param: null,
        code: 'malformed_request',
      },
    });
    socket.end(
      'HTTP/1.1 ' + status + ' ' + (status === 431 ? 'Request Header Fields Too Large' : 'Bad Request') + '\r\n'
      + 'Content-Type: application/json; charset=utf-8\r\n'
      + 'Content-Length: ' + Buffer.byteLength(body) + '\r\n'
      + 'Cache-Control: no-store\r\n'
      + 'X-Content-Type-Options: nosniff\r\n'
      + 'Connection: close\r\n\r\n'
      + body,
    );
  });

  return server;
}
