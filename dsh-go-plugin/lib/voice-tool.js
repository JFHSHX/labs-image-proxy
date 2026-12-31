import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensureServiceRunning, requestVoice, resolveSettings } from './index.js'

const DEFAULT_OUTPUT_DIR = process.env.LABS_OUTPUT_DIR || path.join(os.homedir(), 'Downloads')
const MAX_TEXT_CHARS = 8000
const MAX_FILENAME_CHARS = 80

const AUDIO_EXTENSIONS = new Map([
  ['audio/mpeg', '.mp3'],
  ['audio/mp3', '.mp3'],
  ['audio/wav', '.wav'],
  ['audio/x-wav', '.wav'],
  ['audio/wave', '.wav'],
  ['audio/ogg', '.ogg'],
  ['audio/oga', '.ogg'],
  ['audio/aac', '.aac'],
  ['audio/mp4', '.m4a'],
  ['audio/m4a', '.m4a'],
  ['audio/flac', '.flac'],
  ['audio/webm', '.webm'],
])

const FORMAT_EXTENSIONS = new Map([
  ['mp3', '.mp3'],
  ['wav', '.wav'],
  ['ogg', '.ogg'],
  ['opus', '.ogg'],
  ['aac', '.aac'],
  ['m4a', '.m4a'],
  ['flac', '.flac'],
  ['webm', '.webm'],
])

function defaultOutputDir(config) {
  const raw = config?.outputDir ?? DEFAULT_OUTPUT_DIR
  return String(raw)
}

function safeFilename(raw, index, count, extension) {
  let base = String(raw ?? '').trim()
  base = path.basename(base).replace(/[<>:"|?*\u0000-\u001f]/g, '')
  base = base.replace(/\.[^./\\]+$/, '').slice(0, MAX_FILENAME_CHARS)
  if (base === '') base = 'labs-voice'
  if (/^[._-]+$/.test(base)) base = 'labs-voice'
  const suffix = count > 1 ? '-' + (index + 1) : ''
  return base + suffix + extension
}

function markdownAudio(filePath, index, count) {
  const label = count > 1 ? 'Labs voice ' + (index + 1) : 'Labs voice'
  return '[' + label + '](<' + filePath + '>)'
}

function sniffAudioType(buffer) {
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio/wav'
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'fLaC') return 'audio/flac'
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x4f, 0x67, 0x67, 0x53]))) return 'audio/ogg'
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'audio/webm'
  if (buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4'
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0x49, 0x44, 0x33]))) return 'audio/mpeg'
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] === 0xf1 || buffer[1] === 0xf9)) return 'audio/aac'
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  return ''
}

function audioExtension(row, buffer) {
  const contentType = String(row?.content_type ?? '').split(';')[0].trim().toLowerCase()
  if (AUDIO_EXTENSIONS.has(contentType)) return AUDIO_EXTENSIONS.get(contentType)
  const format = String(row?.format ?? '').trim().toLowerCase()
  if (FORMAT_EXTENSIONS.has(format)) return FORMAT_EXTENSIONS.get(format)
  const detected = sniffAudioType(buffer)
  if (detected && AUDIO_EXTENSIONS.has(detected)) return AUDIO_EXTENSIONS.get(detected)
  return '.audio'
}

export function createLabsVoiceTool(config = {}) {
  return {
    name: 'labs_voice_generate',
    description: 'Generate speech/audio through the local labs-image-proxy OpenAI-compatible gateway using MAI Labs mai-voice-2-1. Returns a saved audio file path and Markdown link for the native dsh-go chat. Do not call present_image; audio is not an image. The prompt is text to speak, not an image prompt.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Text to speak; required, non-empty.',
          maxLength: MAX_TEXT_CHARS,
        },
        model: {
          type: 'string',
          description: 'Optional voice model alias; defaults to local configuration (usually labs-mai-voice-2.1).',
        },
        voice: {
          type: 'string',
          description: 'Optional Labs voice name. Examples: en-US-Harper, en-US-Ava, zh-CN-Xiaoxiao. The exact list comes from Azure 3P voice settings.',
        },
        style: {
          type: 'string',
          description: 'Optional Labs style/emotion. Examples: neutral, cheerful, sad, whisper. The exact list depends on the selected voice.',
        },
        filename: {
          type: 'string',
          description: 'Optional audio basename; the audio extension is added automatically. Saved under the configured output directory by default.',
          maxLength: MAX_FILENAME_CHARS,
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [
        {
          type: 'text',
          text: 'Labs voice saved. Attach it to the final reply as a file link:\n\n' + String(value?.markdown ?? ''),
        },
      ],
    },
    timeoutMs: 180000,
    isConcurrencySafe: true,
    execute: async (args) => {
      const source = args?.text ?? args?.prompt ?? ''
      const text = String(source).trim()
      if (text === '') throw new Error('text must not be empty')
      if (text.length > MAX_TEXT_CHARS) throw new Error('text is too long')

      const settings = await resolveSettings(config)
      if (args?.model !== undefined && String(args.model).trim() !== '') settings.voiceModel = String(args.model).trim()
      if (args?.voice !== undefined && String(args.voice).trim() !== '') settings.voice = String(args.voice).trim()
      if (args?.style !== undefined && String(args.style).trim() !== '') settings.style = String(args.style).trim()

      await ensureServiceRunning(settings, args?.signal)
      const audio = await requestVoice(settings, {
        text,
        voice: settings.voice,
        style: settings.style,
        model: settings.voiceModel,
      }, args?.signal)
      if (!Array.isArray(audio) || audio.length === 0) throw new Error('proxy returned no audio data')

      const outputDir = defaultOutputDir(config)
      await mkdir(outputDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
      const filenameBase = args?.filename ?? ('labs-voice-' + stamp)
      const paths = []

      for (let index = 0; index < audio.length; index += 1) {
        const buffer = Buffer.from(audio[index].b64_json, 'base64')
        if (buffer.length === 0) throw new Error('proxy returned empty audio data')
        const extension = audioExtension(audio[index], buffer)
        const target = path.join(outputDir, safeFilename(filenameBase, index, audio.length, extension))
        await writeFile(target, buffer)
        paths.push(target)
      }

      return {
        savedTo: paths.length === 1 ? paths[0] : paths,
        paths,
        markdown: paths.map((item, index) => markdownAudio(item, index, paths.length)).join('\n\n'),
        count: paths.length,
        model: settings.voiceModel,
        voice: settings.voice,
        style: settings.style,
        format: audio[0]?.format ?? path.extname(paths[0] ?? '').replace(/^\./, ''),
        prompt: text,
      }
    },
  }
}
