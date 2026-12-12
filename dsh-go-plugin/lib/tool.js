import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ensureServiceRunning, requestImages, resolveSettings, withResolutionRequirement } from './index.js'

const DEFAULT_OUTPUT_DIR = '/sdcard/Download/DSH-Go'
const MAX_PROMPT_CHARS = 4000
const MAX_FILENAME_CHARS = 80
const MAX_REFERENCE_IMAGES = 4
const REFERENCE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function defaultOutputDir(config) {
  const raw = config?.outputDir ?? DEFAULT_OUTPUT_DIR
  return String(raw)
}

function safeFilename(raw, index, count) {
  let base = String(raw ?? '').trim()
  base = path.basename(base).replace(/[<>:"|?*\u0000-\u001f]/g, '')
  base = base.replace(/\.[^./\\]+$/, '').slice(0, MAX_FILENAME_CHARS)
  if (base === '') base = 'labs-image'
  if (/^[._-]+$/.test(base)) base = 'labs-image'
  const suffix = count > 1 ? '-' + (index + 1) : ''
  return base + suffix + '.png'
}

function markdownImage(filePath, index, count) {
  const alt = count > 1 ? 'Labs image ' + (index + 1) : 'Labs image'
  return '![' + alt + '](<' + filePath + '>)'
}

function sniffImageType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return 'application/octet-stream'
}

function imageMimeFromPath(filePath) {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.png') return 'image/png'
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'
  if (extension === '.webp') return 'image/webp'
  return 'application/octet-stream'
}

function dataUrlFromBytes(buffer, contentType) {
  return 'data:' + contentType + ';base64,' + buffer.toString('base64')
}

function isBase64String(value) {
  const compact = value.replace(/\s+/g, '')
  return compact.length > 0
    && compact.length % 4 === 0
    && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)
}

async function localReference(filePath) {
  const resolved = path.resolve(String(filePath).trim().replace(/^file:\/\//i, ''))
  const bytes = await readFile(resolved)
  let contentType = imageMimeFromPath(resolved)
  if (!REFERENCE_IMAGE_TYPES.has(contentType)) contentType = sniffImageType(bytes)
  if (!REFERENCE_IMAGE_TYPES.has(contentType)) {
    throw new Error('参考图必须是 JPEG/PNG/WebP: ' + path.basename(resolved))
  }
  return { payload: dataUrlFromBytes(bytes, contentType), sourcePath: resolved }
}

async function remoteReference(url) {
  const response = await fetch(String(url).trim(), { method: 'GET' })
  if (!response.ok) throw new Error('参考图下载失败 HTTP ' + response.status)
  const bytes = Buffer.from(await response.arrayBuffer())
  const headerType = String(response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  let contentType = REFERENCE_IMAGE_TYPES.has(headerType) ? headerType : sniffImageType(bytes)
  if (!REFERENCE_IMAGE_TYPES.has(contentType)) throw new Error('参考图必须是 JPEG/PNG/WebP')
  return { payload: dataUrlFromBytes(bytes, contentType) }
}

async function normalizeReferenceItem(item) {
  if (typeof item === 'string') {
    const value = item.trim()
    if (value === '') return null
    if (/^data:/i.test(value)) {
      const comma = value.indexOf(',')
      const metadata = comma === -1 ? value.slice(5) : value.slice(5, comma)
      const contentType = metadata.split(';')[0].trim().toLowerCase()
      if (!REFERENCE_IMAGE_TYPES.has(contentType)) throw new Error('参考图必须是 JPEG/PNG/WebP')
      return { payload: value }
    }
    if (/^https?:\/\//i.test(value)) return remoteReference(value)
    if (isBase64String(value)) {
      const compact = value.replace(/\s+/g, '')
      const bytes = Buffer.from(compact, 'base64')
      const contentType = sniffImageType(bytes)
      if (!REFERENCE_IMAGE_TYPES.has(contentType)) throw new Error('参考图必须是 JPEG/PNG/WebP')
      return { payload: dataUrlFromBytes(bytes, contentType) }
    }
    return localReference(value)
  }

  if (item && typeof item === 'object') {
    const localPath = item.path ?? item.filePath ?? item.file ?? item.localPath
    if (typeof localPath === 'string' && localPath.trim() !== '') return localReference(localPath)
    const remoteUrl = item.url ?? item.href
    if (typeof remoteUrl === 'string' && remoteUrl.trim() !== '') return remoteReference(remoteUrl)
    const rawData = item.b64_json ?? item.image ?? item.data
    if (typeof rawData === 'string' && rawData.trim() !== '') return normalizeReferenceItem(rawData)
  }

  throw new Error('参考图格式不正确：应传本地路径、http(s) 图片地址、data URL 或 base64')
}

async function normalizeReferenceImages(args) {
  const raw = []
  if (args?.image !== undefined) raw.push(args.image)
  if (args?.images !== undefined) raw.push(args.images)
  const inputs = raw.flatMap((value) => Array.isArray(value) ? value : [value])
    .filter((value) => value !== undefined && value !== null)
  if (inputs.length > MAX_REFERENCE_IMAGES) throw new Error('参考图最多 4 张')

  const references = []
  for (const item of inputs) {
    const reference = await normalizeReferenceItem(item)
    if (reference) references.push(reference)
  }
  if (inputs.length > 0 && references.length === 0) throw new Error('参考图不能为空')
  return references
}

export function createLabsImageTool(config = {}) {
  return {
    name: 'labs_image_generate',
    description: 'Generate images through the local labs-image-proxy OpenAI-compatible gateway. Every request is biased toward the highest available pixel resolution and maximum clarity; final pixels still depend on the upstream Labs model. If the user sent one or more reference images, pass them as image/images and include every user-provided reference image; do not ignore them and do not run a text-only generation. Returns savedTo PNG paths and Markdown for the native dsh-go chat. After success, call present_image with every path in savedTo, then include the returned Markdown verbatim in the final reply.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Image prompt; required, non-empty. The proxy automatically appends a highest-available-resolution and maximum-clarity requirement.',
          maxLength: MAX_PROMPT_CHARS,
        },
        model: {
          type: 'string',
          description: 'Optional model alias; defaults to local configuration (usually labs-mai-image-2.7).',
        },
        size: {
          type: 'string',
          description: 'Optional size; defaults to local configuration (usually 1024x1024). Examples: 1024x1024, 16:9.',
        },
        n: {
          type: 'integer',
          description: 'Number of images, 1-4; defaults to 1.',
          minimum: 1,
          maximum: 4,
        },
        filename: {
          type: 'string',
          description: 'Optional PNG basename; multiple images are numbered automatically. Saved under /sdcard/Download/DSH-Go by default.',
          maxLength: MAX_FILENAME_CHARS,
        },
        image: {
          type: 'string',
          description: 'Optional single reference image: local file path, http(s) image URL, data URL, or base64 string. When the user sends one reference image, use this.',
        },
        images: {
          type: 'array',
          items: { type: 'string' },
          maxItems: MAX_REFERENCE_IMAGES,
          description: 'Optional reference image array: local paths, http(s) image URLs, data URLs, or base64 strings. Every user-provided reference image must be included; up to 4 images.',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [
        {
          type: 'text',
          text: 'Labs image saved. Call present_image with these paths, then include the returned Markdown verbatim:\n\n' + String(value?.markdown ?? ''),
        },
      ],
    },
    timeoutMs: 180000,
    isConcurrencySafe: true,
    execute: async (args) => {
      const prompt = String(args?.prompt ?? '').trim()
      if (prompt === '') throw new Error('prompt must not be empty')
      if (prompt.length > MAX_PROMPT_CHARS) throw new Error('prompt is too long')

      const count = args?.n === undefined ? 1 : Number(args.n)
      if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error('n must be an integer from 1 to 4')

      const settings = await resolveSettings(config)
      if (args?.model !== undefined) settings.model = String(args.model)
      if (args?.size !== undefined) settings.size = String(args.size)

      const references = await normalizeReferenceImages(args)
      const referencePaths = references.map((reference) => reference.sourcePath).filter(Boolean)
      const upstreamPrompt = withResolutionRequirement(prompt)

      await ensureServiceRunning(settings, args?.signal)
      const images = await requestImages(settings, { prompt: upstreamPrompt, n: count, images: references.map((reference) => reference.payload) }, args?.signal)
      if (!Array.isArray(images) || images.length === 0) throw new Error('proxy returned no image data')

      const outputDir = defaultOutputDir(config)
      await mkdir(outputDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
      let filenameBase = args?.filename ?? ('labs-agent-' + stamp)
      const paths = []

      for (let index = 0; index < images.length; index += 1) {
        let target = path.join(outputDir, safeFilename(filenameBase, index, images.length))
        if (referencePaths.some((referencePath) => path.resolve(referencePath) === path.resolve(target))) {
          filenameBase = 'labs-generated-' + stamp + '-' + (index + 1)
          target = path.join(outputDir, safeFilename(filenameBase, index, images.length))
        }
        const buffer = Buffer.from(images[index], 'base64')
        if (buffer.length === 0) throw new Error('proxy returned empty image data')
        await writeFile(target, buffer)
        paths.push(target)
      }

      return {
        savedTo: paths.length === 1 ? paths[0] : paths,
        paths,
        markdown: paths.map((item, index) => markdownImage(item, index, paths.length)).join('\n\n'),
        count: paths.length,
        model: settings.model,
        size: settings.size,
        prompt: upstreamPrompt,
        referenceCount: references.length,
        referenceImages: referencePaths,
      }
    },
  }
}
