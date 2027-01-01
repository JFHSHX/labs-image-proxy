const errors = {
  invalid_api_key: '代理密钥缺失或不正确，请检查连接设置。',
  authentication_required: '需要有效的 MAI Labs 登录，请在连接设置中更新 Cookie。',
  labs_access_forbidden: '请前往 MAI Labs 完成登录、条款或上传确认。',
  labs_biometric_notice_required: '请先在 MAI Labs 上传一次文件，完成生物识别声明确认。',
  invalid_image_type: '参考图仅支持 JPG、PNG 或 WebP。',
  invalid_audio_type: '请选择 MP3 或 WAV 格式的音频。',
  request_too_large: '请求超过 20 MB，请减小文件后重试。',
  rate_limited: 'MAI Labs 的请求次数已达上限，请稍后再试。',
  no_transcript_returned: '未识别到语音，请试试更清晰的录音。',
  upstream_timeout: 'MAI Labs 响应超时，请稍后重试。',
  upstream_download_failed: '未能下载生成结果，请检查连接。',
};

export async function request(path, { body, signal, key = sessionStorage.getItem('proxyKey') } = {}) {
  const headers = new Headers();
  if (key) headers.set('Authorization', 'Bearer ' + key);
  if (body && !(body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, { method: body ? 'POST' : 'GET', headers, body, signal, redirect: 'error' });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('无法连接本地网关，请检查服务是否正在运行。');
  }
  const result = await response.json();
  if (!response.ok) {
    const code = result.error?.code;
    const message = errors[code] || result.error?.message || '请求失败，请稍后重试。';
    throw Object.assign(new Error(message), { code });
  }
  return result;
}

function decode(base64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function generateImages({ prompt, model, size, n }, references, signal) {
  const fields = { prompt, model, size, n, response_format: 'b64_json' };
  let body = fields;
  if (references.length) {
    body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.append(name, value);
    for (const file of references) body.append('image', file);
  }
  const path = references.length ? '/v1/images/edits' : '/v1/images/generations';
  const { data } = await request(path, { body, signal });
  return data.map(item => {
    const bytes = decode(item.b64_json);
    // Unlike speech responses, image results don't carry their MIME type.
    const type = { 0xff: 'image/jpeg', 0x89: 'image/png', 0x52: 'image/webp', 0x47: 'image/gif' }[bytes[0]];
    if (!type) throw new Error('无法识别返回的图像格式。');
    return new Blob([bytes], { type });
  });
}

export async function generateSpeech({ input, voice, style }, signal) {
  const body = { input, voice, style, response_format: 'b64_json' };
  const { data } = await request('/v1/audio/speech', { body, signal });
  return data.map(item => new Blob([decode(item.b64_json)], { type: item.content_type || 'audio/mpeg' }));
}

export async function transcribe(file, { mode, diarize, hotwords }, signal) {
  const body = new FormData();
  body.append('file', file);
  body.append('transcript_mode', mode);
  body.append('diarize', String(diarize));
  if (hotwords) body.append('hotwords', hotwords);
  body.append('response_format', 'verbose_json');
  const { text, segments } = await request('/v1/audio/transcriptions', { body, signal });
  if (segments?.length && (!text?.trim() || (diarize && segments.some(item => item.speaker != null)))) {
    const lines = segments.filter(item => item.text).map(item => {
      if (!diarize || item.speaker == null) return item.text;
      return '说话人 ' + item.speaker + '　' + item.text;
    });
    if (lines.length) return lines.join('\n');
  }
  if (!text?.trim()) throw new Error(errors.no_transcript_returned);
  return text;
}
