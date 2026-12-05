import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ensureServiceRunning, requestImages, resolveSettings } from './index.js'

const DEFAULT_OUTPUT_DIR = '/sdcard/Download/DSH-Go'
const MAX_PROMPT_CHARS = 4000
const MAX_FILENAME_CHARS = 80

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

export function createLabsImageTool(config = {}) {
  return {
    name: 'labs_image_generate',
    description: 'Generate images through the local labs-image-proxy OpenAI-compatible gateway. Returns savedTo PNG paths and Markdown for the native dsh-go chat. After success, call present_image with every path in savedTo, then include the returned Markdown verbatim in the final reply.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Image prompt; required, non-empty.',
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

      await ensureServiceRunning(settings, args?.signal)
      const images = await requestImages(settings, { prompt, n: count }, args?.signal)
      if (!Array.isArray(images) || images.length === 0) throw new Error('proxy returned no image data')

      const outputDir = defaultOutputDir(config)
      await mkdir(outputDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
      const filenameBase = args?.filename ?? ('labs-agent-' + stamp)
      const paths = []

      for (let index = 0; index < images.length; index += 1) {
        const target = path.join(outputDir, safeFilename(filenameBase, index, images.length))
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
        prompt,
      }
    },
  }
}
