import { createHash, timingSafeEqual } from 'node:crypto';

export const MAX_BODY_BYTES = 20 * 1024 * 1024;

export class HttpError extends Error {
  constructor(status, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'HttpError';
    this.status = status;
    this.type = options.type ?? 'invalid_request_error';
    this.param = options.param ?? null;
    this.code = options.code ?? null;
    this.headers = options.headers ?? {};
  }
}

export function setSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
}

export function sendJson(res, status, payload, headers = {}) {
  if (res.writableEnded) return;

  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    ...headers,
  });
  res.end(body);
}

export function sendError(res, error) {
  const known = error instanceof HttpError;
  const status = known ? error.status : 500;
  const payload = {
    error: {
      message: known ? error.message : 'Internal gateway error',
      type: known ? error.type : 'api_error',
      param: known ? error.param : null,
      code: known ? error.code : 'internal_error',
    },
  };

  sendJson(res, status, payload, known ? error.headers : {});
}

export function apiKeyMatches(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const actualDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function drainRequest(req) {
  req.on('error', () => {});
  req.resume();
}

export async function readRequestBody(req, limit = MAX_BODY_BYTES) {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new TypeError('Body limit must be a non-negative safe integer');
  }

  const encoding = req.headers['content-encoding'];
  if (encoding && encoding.toLowerCase() !== 'identity') {
    drainRequest(req);
    throw new HttpError(415, 'Content-Encoding is not supported', {
      code: 'unsupported_content_encoding',
    });
  }

  const lengthHeader = req.headers['content-length'];
  if (lengthHeader !== undefined) {
    const length = Number(lengthHeader);
    if (!Number.isSafeInteger(length) || length < 0) {
      drainRequest(req);
      throw new HttpError(400, 'Invalid Content-Length header', { code: 'invalid_content_length' });
    }
    if (length > limit) {
      drainRequest(req);
      throw new HttpError(413, 'Request body exceeds the 20 MiB limit', {
        code: 'request_too_large',
      });
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
    };

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) {
        chunks.length = 0;
        drainRequest(req);
        reject(error);
      } else {
        resolve(value);
      }
    };

    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) {
        finish(new HttpError(413, 'Request body exceeds the 20 MiB limit', {
          code: 'request_too_large',
        }));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(null, Buffer.concat(chunks, size));
    const onError = (error) => finish(new HttpError(400, 'Failed to read request body', {
      code: 'request_body_error',
      cause: error,
    }));
    const onAborted = () => finish(new HttpError(400, 'Request body was aborted', {
      code: 'request_aborted',
    }));

    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', onError);
    req.once('aborted', onAborted);
  });
}

function mediaType(value) {
  return typeof value === 'string' ? value.split(';', 1)[0].trim().toLowerCase() : '';
}

function requireJsonContentType(req) {
  const type = mediaType(req.headers['content-type']);
  if (!/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json$/.test(type)) {
    throw new HttpError(415, 'Content-Type must be application/json', {
      code: 'unsupported_media_type',
    });
  }
}

export async function readJsonObject(req, limit = MAX_BODY_BYTES) {
  requireJsonContentType(req);
  const body = await readRequestBody(req, limit);
  if (body.length === 0) {
    throw new HttpError(400, 'Request body must contain a JSON object', { code: 'invalid_json' });
  }

  let value;
  try {
    value = JSON.parse(body.toString('utf8'));
  } catch (error) {
    throw new HttpError(400, 'Request body contains invalid JSON', {
      code: 'invalid_json',
      cause: error,
    });
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'Request body must be a JSON object', { code: 'invalid_json' });
  }
  return value;
}

function multipartBoundary(contentType) {
  if (mediaType(contentType) !== 'multipart/form-data') {
    throw new HttpError(415, 'Content-Type must be multipart/form-data or application/json', {
      code: 'unsupported_media_type',
    });
  }

  const match = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary || boundary.length > 70 || /[\r\n]/.test(boundary)) {
    throw new HttpError(400, 'Multipart boundary is missing or invalid', { code: 'invalid_multipart' });
  }
  return boundary;
}

function dispositionParameter(disposition, parameter) {
  const prefix = '(?:^|;)\\s*' + parameter + '\\s*=\\s*';
  const quoted = new RegExp(prefix + '"([^"]*)"', 'i').exec(disposition);
  if (quoted) return quoted[1];
  return new RegExp(prefix + '([^;\\s]*)', 'i').exec(disposition)?.[1];
}

function parsePartHeaders(block) {
  if (block.length > 16 * 1024) {
    throw new HttpError(400, 'Multipart part headers are too large', { code: 'invalid_multipart' });
  }

  const headers = {};
  for (const line of block.toString('latin1').split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) {
      throw new HttpError(400, 'Malformed multipart part headers', { code: 'invalid_multipart' });
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!name || headers[name] !== undefined) {
      throw new HttpError(400, 'Malformed or duplicate multipart part header', {
        code: 'invalid_multipart',
      });
    }
    headers[name] = value;
  }
  return headers;
}

function findDataBoundary(body, marker, start) {
  let candidate = body.indexOf(marker, start);
  while (candidate !== -1) {
    const suffixStart = candidate + marker.length;
    const suffix = body.subarray(suffixStart, suffixStart + 2).toString('latin1');
    if (suffix === '\r\n' || suffix === '--') return candidate;
    candidate = body.indexOf(marker, candidate + 2);
  }
  return -1;
}

export function parseMultipart(body, contentType) {
  const boundary = multipartBoundary(contentType);
  const delimiter = Buffer.from('--' + boundary, 'latin1');
  const dataBoundary = Buffer.from('\r\n--' + boundary, 'latin1');
  const parts = [];

  if (!body.subarray(0, delimiter.length).equals(delimiter)) {
    throw new HttpError(400, 'Malformed multipart opening boundary', { code: 'invalid_multipart' });
  }

  let cursor = delimiter.length;
  while (true) {
    const suffix = body.subarray(cursor, cursor + 2).toString('latin1');
    if (suffix === '--') return parts;
    if (suffix !== '\r\n') {
      throw new HttpError(400, 'Malformed multipart boundary suffix', { code: 'invalid_multipart' });
    }
    cursor += 2;

    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), cursor);
    if (headerEnd === -1) {
      throw new HttpError(400, 'Unterminated multipart part headers', { code: 'invalid_multipart' });
    }
    const headers = parsePartHeaders(body.subarray(cursor, headerEnd));
    const disposition = headers['content-disposition'];
    if (!disposition || !/^form-data(?:\s*;|$)/i.test(disposition)) {
      throw new HttpError(400, 'Multipart part must use form-data disposition', {
        code: 'invalid_multipart',
      });
    }
    const name = dispositionParameter(disposition, 'name');
    if (!name) {
      throw new HttpError(400, 'Multipart part is missing its field name', {
        code: 'invalid_multipart',
      });
    }
    const filename = dispositionParameter(disposition, 'filename');
    const dataStart = headerEnd + 4;
    const dataEnd = findDataBoundary(body, dataBoundary, dataStart);
    if (dataEnd === -1) {
      throw new HttpError(400, 'Unterminated multipart part', { code: 'invalid_multipart' });
    }

    parts.push({
      name,
      filename: filename === undefined ? undefined : filename.replace(/^.*[\\/]/, '').slice(0, 255),
      hasFilename: filename !== undefined,
      contentType: mediaType(headers['content-type']) || undefined,
      data: body.subarray(dataStart, dataEnd),
    });
    if (parts.length > 32) {
      throw new HttpError(400, 'Multipart request contains too many parts', {
        code: 'too_many_parts',
      });
    }
    cursor = dataEnd + dataBoundary.length;
  }
}

export async function readMultipart(req, limit = MAX_BODY_BYTES) {
  const boundary = multipartBoundary(req.headers['content-type']);
  const body = await readRequestBody(req, limit);
  return parseMultipart(body, 'multipart/form-data; boundary="' + boundary + '"');
}
