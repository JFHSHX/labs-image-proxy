import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ensureServiceRunning, requestTranscribe, resolveSettings } from './index.js'

const MAX_AUDIO_BYTES = 10 * 1024 * 1024

const EXTENSION_MIME = new Map([
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
])

function sniffAudioType(buffer) {
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio/wav'
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0x49, 0x44, 0x33]))) return 'audio/mpeg'
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  return ''
}

export function createLabsTranscribeTool(config = {}) {
  return {
    name: 'labs_transcribe',
    description: 'Transcribe speech to text through the local labs-image-proxy OpenAI-compatible gateway using MAI Labs mai-transcribe-2-5. Provide a local MP3 or WAV file (at most 10 MiB); returns the transcript text. Optional diarize marks speakers; hotwords improve names and domain terms. The file is read locally and sent only to the local gateway.',
    parameters: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          description: 'Path to a local MP3 or WAV audio file; required, at most 10 MiB.',
        },
        model: {
          type: 'string',
          description: 'Optional transcribe model alias; defaults to local configuration (usually labs-mai-transcribe-2.5).',
        },
        diarize: {
          type: 'boolean',
          description: 'Optional; mark different speakers in the transcript.',
        },
        hotwords: {
          type: 'string',
          description: 'Optional space-separated hotwords (at most 1000 characters) to improve recognition of names and domain terms.',
        },
        transcript_mode: {
          type: 'string',
          enum: ['verbatim', 'clean'],
          description: 'Optional; verbatim keeps filler words, clean removes them. Omit to use the upstream default.',
        },
      },
      required: ['file'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [
        {
          type: 'text',
          text: String(value?.text ?? ''),
        },
      ],
    },
    timeoutMs: 230000,
    isConcurrencySafe: true,
    execute: async (args) => {
      const filePath = String(args?.file ?? '').trim()
      if (filePath === '') throw new Error('file must not be empty')

      const settings = await resolveSettings(config)
      if (args?.model !== undefined && String(args.model).trim() !== '') settings.transcribeModel = String(args.model).trim()

      let bytes
      try {
        bytes = await readFile(filePath)
      } catch {
        throw new Error('cannot read audio file: ' + filePath)
      }
      if (bytes.length === 0) throw new Error('audio file is empty')
      if (bytes.length > MAX_AUDIO_BYTES) throw new Error('audio file exceeds the 10 MiB limit')

      const extension = path.extname(filePath).toLowerCase()
      const detected = sniffAudioType(bytes)
      const declared = EXTENSION_MIME.get(extension) ?? ''
      const allowed = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'])
      const mimeType = allowed.has(detected) ? detected : allowed.has(declared) ? declared : ''
      if (mimeType === '') {
        throw new Error('only MP3 or WAV files are supported for transcription; got ' + (extension || 'unknown type'))
      }

      await ensureServiceRunning(settings, args?.signal)
      const hotwords = args?.hotwords === undefined || args?.hotwords === null ? '' : String(args.hotwords).trim()
      const transcriptMode = args?.transcript_mode === undefined || args?.transcript_mode === null ? '' : String(args.transcript_mode).trim()
      const result = await requestTranscribe(settings, {
        bytes,
        mimeType,
        fileName: path.basename(filePath),
        model: settings.transcribeModel,
        diarize: args?.diarize === true,
        ...(hotwords !== '' ? { hotwords } : {}),
        ...(transcriptMode !== '' ? { transcriptMode } : {}),
      }, args?.signal)

      return {
        text: result.text,
        ...(result.segments ? { segments: result.segments } : {}),
        model: result.model || settings.transcribeModel,
        file: filePath,
        bytes: bytes.length,
        diarize: args?.diarize === true,
      }
    },
  }
}
