import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createLabsImageTool } from './tool.js'
import { createLabsVoiceTool } from './voice-tool.js'
import { createLabsTranscribeTool } from './transcribe-tool.js'
import { createLabsInspirationTool } from './inspiration-tool.js'

export const name = 'local-labs-image-proxy'

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const projectDir = path.resolve(pluginDir, '..')
const envFile = path.join(projectDir, '.env')
const assetDir = path.join(pluginDir, 'assets')
const latestImage = path.join(assetDir, 'labs-latest.png')
const latestImageAsset = 'asset:labs-latest.png'
const latestImageRoute = '/dsh-go/v1/assets/local-labs-image-proxy/labs-latest.png'
const latestMarkdown = '![Labs 出图](' + latestImageRoute + ')'

export const DEFAULT_BASE_URL = 'http://127.0.0.1:8789'
export const DEFAULT_MODEL = 'labs-mai-image-2.7'
export const DEFAULT_SIZE = '1024x1024'
export const DEFAULT_VOICE_MODEL = 'labs-mai-voice-2.1'
export const DEFAULT_TRANSCRIBE_MODEL = 'labs-mai-transcribe-2.5'
export const DEFAULT_VOICE = 'en-US-Harper'
export const DEFAULT_STYLE = 'neutral'

const startScript = path.join(projectDir, 'start.sh')
const STARTUP_TIMEOUT_MS = 20000
const STARTUP_POLL_MS = 250
let startupPromise = null

function zh(event) {
  return !String(event?.locale).startsWith('en')
}

function parseEnv(text) {
  const map = {}
  for (const line of String(text).split(String.fromCharCode(10))) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1)
    }
    map[key] = value
  }
  return map
}

export async function loadEnv() {
  try {
    return parseEnv(await readFile(envFile, 'utf8'))
  } catch {
    return {}
  }
}

export async function resolveSettings(config = {}) {
  const env = await loadEnv()
  const rawBase = config.baseUrl ?? env.LABS_PROXY_BASE_URL ?? DEFAULT_BASE_URL
  const baseUrl = String(rawBase).replace(/\/+$/, '')
  const apiKey = config.apiKey ?? env.PROXY_API_KEY
  const model = config.model ?? env.LABS_MODEL ?? DEFAULT_MODEL
  const size = config.size ?? env.LABS_IMAGE_SIZE ?? DEFAULT_SIZE
  const voiceModel = config.voiceModel ?? env.LABS_VOICE_MODEL ?? DEFAULT_VOICE_MODEL
  const voice = config.voice ?? env.LABS_VOICE ?? DEFAULT_VOICE
  const style = config.style ?? env.LABS_STYLE ?? DEFAULT_STYLE
  const transcribeModel = config.transcribeModel ?? env.LABS_TRANSCRIBE_MODEL ?? DEFAULT_TRANSCRIBE_MODEL
  return {
    baseUrl,
    apiKey: String(apiKey ?? ''),
    model: String(model),
    size: String(size),
    voiceModel: String(voiceModel),
    voice: String(voice),
    style: String(style),
    transcribeModel: String(transcribeModel),
  }
}

export function friendly(error, isZh) {
  const raw = error?.message ? String(error.message) : String(error ?? '')
  if (raw.includes('取消') || raw.toLowerCase().includes('aborted')) return isZh ? '已取消出图' : 'Image request canceled'
  if (raw.includes('本地服务启动失败')) return isZh ? '本地服务启动失败，端口可能被占用' : 'Failed to start the local service; the port may be in use'
  if (raw.includes('fetch failed')) return isZh ? '本地出图服务没启动或连不上' : 'Local image service is unreachable'
  if (raw.includes('超时') || raw.toLowerCase().includes('timeout')) return isZh ? '出图超时了' : 'Image request timed out'
  if (raw.includes('写入') || raw.toLowerCase().includes('write')) return isZh ? '图片保存失败' : 'Could not save the image'
  if (raw.includes('没有返回图片数据')) return isZh ? '代理没有返回图片数据' : 'The proxy returned no image data'
  if (raw.includes('访问密钥')) return isZh ? '本地出图服务没配访问密钥' : 'The local image service has no API key'
  if (raw.includes('401') || raw.includes('403') || raw.includes('拒绝')) return isZh ? '本地代理拒绝了访问' : 'The local proxy rejected the request'
  if (raw.includes('429') || raw.includes('限流')) return isZh ? '上游限流，稍后再试' : 'Upstream is rate-limiting; try again later'
  if (raw.includes('400') || raw.includes('参数') || raw.includes('prompt') || raw.includes('model') || raw.includes('size')) return isZh ? '请求没通过，检查提示词或参数' : 'Request rejected; check prompt or parameters'
  if (/^\d{3}$/.test(raw) || raw.includes('服务出错')) return isZh ? '本地或上游服务出错' : 'The local or upstream service failed'
  return raw.slice(0, 120)
}

export async function readHealth(settings) {
  try {
    const response = await fetch(settings.baseUrl + '/healthz', { method: 'GET' })
    if (!response.ok) {
      return { status: 'down', statusText: '服务异常 ' + response.status, cookieConfigured: false }
    }
    const body = await response.json().catch(() => ({}))
    const cookie = body?.session?.cookie_configured === true
    return {
      status: cookie ? 'ready' : 'setup',
      statusText: cookie ? '就绪' : '缺少账号 Cookie',
      cookieConfigured: cookie,
    }
  } catch {
    return { status: 'down', statusText: '服务未连接', cookieConfigured: false }
  }
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    if (signal) {
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new Error('取消'))
      }, { once: true })
    }
  })
}

function startLocalService() {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn('bash', [startScript], {
        cwd: projectDir,
        detached: true,
        stdio: 'ignore',
        env: process.env,
      })
    } catch {
      reject(new Error('本地服务启动失败'))
      return
    }
    child.on('error', () => reject(new Error('本地服务启动失败')))
    child.unref()
    resolve()
  })
}

async function waitForService(settings, signal) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  for (;;) {
    if (signal?.aborted) throw new Error('取消')
    const health = await readHealth(settings)
    if (health.status !== 'down') return health
    if (Date.now() >= deadline) return health
    await delay(STARTUP_POLL_MS, signal)
  }
}

export async function ensureServiceRunning(settings, signal) {
  const current = await readHealth(settings)
  if (current.status !== 'down') return current
  if (!startupPromise) {
    startupPromise = (async () => {
      await startLocalService()
      const health = await waitForService(settings, signal)
      if (health.status === 'down') throw new Error('本地服务启动失败')
      return health
    })().finally(() => {
      startupPromise = null
    })
  }
  return startupPromise
}

export async function requestImages(settings, options, signal) {
  const prompt = String(options?.prompt ?? '').trim()
  const count = Number(options?.n ?? 1)
  if (prompt === '') throw new Error('prompt 不能为空')
  if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error('n 必须是 1-4 的整数')

  const references = Array.isArray(options?.images)
    ? options.images.filter((value) => typeof value === 'string' && value.trim() !== '').map((value) => value.trim())
    : []
  if (references.length > 4) throw new Error('参考图最多 4 张')
  const hasReferences = references.length > 0
  const endpoint = hasReferences ? '/v1/images/edits' : '/v1/images/generations'
  const body = {
    model: settings.model,
    prompt,
    n: count,
    size: settings.size,
    response_format: 'b64_json',
  }
  if (hasReferences) body.image = references.length === 1 ? references[0] : references

  const headers = { 'content-type': 'application/json' }
  if (settings.apiKey) headers.authorization = 'Bearer ' + settings.apiKey
  let response
  try {
    response = await fetch(settings.baseUrl + endpoint, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('fetch failed')
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error('HTTP ' + response.status + (detail ? ': ' + detail.slice(0, 200) : ''))
  }
  const payload = await response.json().catch(() => ({}))
  const rows = Array.isArray(payload?.data) ? payload.data : []
  const images = rows.map((row) => row?.b64_json).filter((value) => typeof value === 'string' && value.length > 0)
  if (images.length === 0) throw new Error('没有返回图片数据')
  return images
}

export async function requestVoice(settings, options, signal) {
  const source = options?.text ?? options?.prompt ?? ''
  const text = String(source).trim()
  if (text === '') throw new Error('text 不能为空')
  if (text.length > 32000) throw new Error('text 太长了')

  const voice = String(options?.voice ?? settings.voice ?? DEFAULT_VOICE).trim()
  const style = String(options?.style ?? settings.style ?? DEFAULT_STYLE).trim()
  if (voice === '' || style === '') throw new Error('voice 和 style 不能为空')

  const headers = { 'content-type': 'application/json' }
  if (settings.apiKey) headers.authorization = 'Bearer ' + settings.apiKey
  const body = {
    model: String(options?.model ?? settings.voiceModel ?? DEFAULT_VOICE_MODEL),
    input: text,
    voice,
    style,
    response_format: 'b64_json',
  }
  let response
  try {
    response = await fetch(settings.baseUrl + '/v1/audio/speech', {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('fetch failed')
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error('HTTP ' + response.status + (detail ? ': ' + detail.slice(0, 200) : ''))
  }
  const payload = await response.json().catch(() => ({}))
  const rows = Array.isArray(payload?.data) ? payload.data : []
  const audio = rows
    .map((row) => ({
      b64_json: typeof row?.b64_json === 'string' ? row.b64_json : '',
      format: typeof row?.format === 'string' ? row.format : '',
      content_type: typeof row?.content_type === 'string' ? row.content_type : '',
    }))
    .filter((row) => row.b64_json !== '')
  if (audio.length === 0) throw new Error('没有返回语音数据')
  return audio
}

export async function requestTranscribe(settings, options, signal) {
  const bytes = options?.bytes
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('没有音频数据')
  const mimeType = String(options?.mimeType ?? 'audio/wav')

  const headers = { 'content-type': 'application/json' }
  if (settings.apiKey) headers.authorization = 'Bearer ' + settings.apiKey
  const body = {
    model: String(options?.model ?? settings.transcribeModel ?? DEFAULT_TRANSCRIBE_MODEL),
    file: 'data:' + mimeType + ';base64,' + bytes.toString('base64'),
  }
  if (typeof options?.fileName === 'string' && options.fileName.trim() !== '') body.file_name = options.fileName.trim()
  if (options?.diarize === true) body.diarize = true
  if (typeof options?.hotwords === 'string' && options.hotwords.trim() !== '') body.hotwords = options.hotwords.trim()
  if (typeof options?.transcriptMode === 'string' && options.transcriptMode.trim() !== '') body.transcript_mode = options.transcriptMode.trim()

  let response
  try {
    response = await fetch(settings.baseUrl + '/v1/audio/transcriptions', {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('fetch failed')
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error('HTTP ' + response.status + (detail ? ': ' + detail.slice(0, 200) : ''))
  }
  const payload = await response.json().catch(() => ({}))
  const text = typeof payload?.text === 'string' ? payload.text.trim() : ''
  if (text === '') throw new Error('没有返回转写文本')
  return {
    text,
    ...(Array.isArray(payload?.segments) && payload.segments.length > 0 ? { segments: payload.segments } : {}),
    ...(typeof payload?.model === 'string' && payload.model !== '' ? { model: payload.model } : {}),
  }
}

export function apply(ctx, config = {}) {
  const mountTools = (toolCtx) => {
    if (!toolCtx?.tools?.register) throw new Error('local-labs-image-proxy: tools service unavailable')
    toolCtx.tools.register(createLabsImageTool(config))
    toolCtx.tools.register(createLabsVoiceTool(config))
    toolCtx.tools.register(createLabsTranscribeTool(config))
    toolCtx.tools.register(createLabsInspirationTool(config))
  }
  if (typeof ctx.inject !== 'function') {
    if (ctx.tools?.register) mountTools(ctx)
    else throw new Error('local-labs-image-proxy: host does not support tools')
  } else {
    ctx.inject(['tools'], mountTools)
  }

  ctx.inject(['dshGo'], (ctx) => {
    let panel = {
      status: 'unknown',
      statusText: '尚未检测',
      baseUrl: DEFAULT_BASE_URL,
      model: DEFAULT_MODEL,
      size: DEFAULT_SIZE,
      keyConfigured: false,
      cookieConfigured: false,
      cookieText: '未检测',
      keyText: '未检测',
      prompt: '',
      updatedAt: '',
      markdown: '',
      src: latestImageAsset,
    }

    ctx.dshGo.on('labs-generate', (scope, event) => {
      const isZh = zh(event)
      const draft = String(scope.draft ?? '').trim()
      if (draft === '') {
        return { toast: isZh ? '先在输入框写想画的内容' : 'Write a prompt in the input box first' }
      }
      return {
        pending: {
          label: isZh ? '正在启动并出图' : 'Starting and drawing',
          timeoutMs: 60000,
        },
        result: async (signal) => {
          try {
            const settings = await resolveSettings(config)
            const health = await ensureServiceRunning(settings, signal)
            const [image] = await requestImages(settings, { prompt: draft, n: 1 }, signal)
            await mkdir(assetDir, { recursive: true })
            await writeFile(latestImage, Buffer.from(image, 'base64'))
            panel = {
              ...panel,
              ...health,
              baseUrl: settings.baseUrl,
              model: settings.model,
              size: settings.size,
              keyConfigured: Boolean(settings.apiKey),
              cookieText: health.cookieConfigured ? '已配置' : '未配置',
              keyText: settings.apiKey ? '已配置' : '未配置',
              prompt: draft,
              updatedAt: new Date().toISOString(),
              markdown: latestMarkdown,
              src: latestImageAsset,
            }
            return [
              { type: 'copy', text: latestMarkdown },
              { type: 'toast', text: isZh ? '图片已生成，已复制 Markdown' : 'Image ready; Markdown copied' },
              { type: 'patch', id: 'labs-panel', data: panel },
            ]
          } catch (error) {
            return { toast: friendly(error, isZh) }
          }
        },
      }
    })

    ctx.dshGo.panel('labs-panel', {
      view: (scope, caps) => {
        const isZh = !String(caps?.locale).startsWith('en')
        return {
          type: 'stack',
          title: isZh ? 'Labs 出图' : 'Labs Image',
          children: [
            {
              type: 'metric',
              label: isZh ? '本地服务' : 'Service',
              value: { $: 'data.statusText' },
              caption: { $: 'data.baseUrl' },
            },
            {
              type: 'keyValue',
              items: [
                ['模型', { $: 'data.model' }],
                ['尺寸', { $: 'data.size' }],
                ['账号 Cookie', { $: 'data.cookieText' }],
                ['访问密钥', { $: 'data.keyText' }],
                ['最近提示词', { $: 'data.prompt' }],
                ['更新时间', { $: 'data.updatedAt' }],
              ],
            },
            {
              type: 'image',
              src: { $: 'data.src' },
              alt: isZh ? '最近生成的图片' : 'Latest image',
              aspect: 1,
            },
            {
              type: 'actions',
              items: [
                { label: isZh ? '刷新' : 'Refresh', action: 'refresh', icon: 'refresh' },
                { label: isZh ? '复制' : 'Copy', action: 'copy', icon: 'copy' },
              ],
            },
            {
              type: 'text',
              text: isZh
                ? '在输入框写提示词，点上方「出图」。服务没启动时会自动拉起；生成后只复制 Markdown，不会自动发送。'
                : 'Type a prompt, tap Draw above. The local service starts automatically if it is down. It copies Markdown only and never sends it.',
            },
          ],
        }
      },
      data: async (scope, emit) => {
        try {
          const settings = await resolveSettings(config)
          const health = await readHealth(settings)
          panel = {
            ...panel,
            ...health,
            baseUrl: settings.baseUrl,
            model: settings.model,
            size: settings.size,
            keyConfigured: Boolean(settings.apiKey),
            cookieText: health.cookieConfigured ? '已配置' : '未配置',
            keyText: settings.apiKey ? '已配置' : '未配置',
          }
        } catch {
          panel = { ...panel, statusText: '检测失败' }
        }
        emit(panel)
        return () => {}
      },
      actions: {
        refresh: async (scope, event) => {
          try {
            const settings = await resolveSettings(config)
            const health = await readHealth(settings)
            panel = {
              ...panel,
              ...health,
              baseUrl: settings.baseUrl,
              model: settings.model,
              size: settings.size,
              keyConfigured: Boolean(settings.apiKey),
              cookieText: health.cookieConfigured ? '已配置' : '未配置',
              keyText: settings.apiKey ? '已配置' : '未配置',
            }
            return { patch: panel, toast: zh(event) ? '已刷新状态' : 'Status refreshed' }
          } catch {
            return { toast: zh(event) ? '刷新失败' : 'Refresh failed' }
          }
        },
        copy: (scope, event) => {
          if (!panel.markdown) {
            return { toast: zh(event) ? '还没有生成图片' : 'No image yet' }
          }
          return { copy: panel.markdown, toast: zh(event) ? '已复制图片 Markdown' : 'Image Markdown copied' }
        },
      },
    })
  })
}
