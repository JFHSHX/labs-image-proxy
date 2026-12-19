import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createLabsTranscribeTool } from '../dsh-go-plugin/lib/transcribe-tool.js'

const WAV_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
  0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x44, 0xac, 0x00, 0x00, 0x88, 0x58, 0x01, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61,
  0x00, 0x00, 0x00, 0x00,
])

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve('http://127.0.0.1:' + address.port)
    })
  })
}

async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 1024 * 1024) throw new Error('request body too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

test('labs_transcribe reads a local wav and returns the transcript', async (t) => {
  const seen = []
  const server = createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ session: { cookie_configured: true } }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/audio/transcriptions') {
      readJsonBody(request).then((body) => {
        seen.push(body)
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ text: '你好，世界。', model: 'labs-mai-transcribe-2.5' }))
      }).catch(() => {
        response.writeHead(500, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'bad request body' } }))
      })
      return
    }
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: { message: 'not found' } }))
  })
  const origin = await listen(server)
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-transcribe-'))

  try {
    const audioPath = path.join(workDir, 'clip.wav')
    await writeFile(audioPath, WAV_BYTES)
    const tool = createLabsTranscribeTool({ baseUrl: origin, apiKey: '', transcribeModel: 'labs-mai-transcribe-2.5' })
    const result = await tool.execute({ file: audioPath, diarize: true, hotwords: 'labs proxy', transcript_mode: 'clean' }, {})

    assert.equal(tool.name, 'labs_transcribe')
    assert.equal(seen.length, 1)
    assert.equal(seen[0].model, 'labs-mai-transcribe-2.5')
    assert.equal(seen[0].file_name, 'clip.wav')
    assert.equal(seen[0].diarize, true)
    assert.equal(seen[0].hotwords, 'labs proxy')
    assert.equal(seen[0].transcript_mode, 'clean')
    assert.ok(seen[0].file.startsWith('data:audio/wav;base64,'))
    assert.ok(Buffer.from(seen[0].file.split(';base64,')[1], 'base64').equals(WAV_BYTES))

    assert.equal(result.text, '你好，世界。')
    assert.equal(result.model, 'labs-mai-transcribe-2.5')
    assert.equal(result.file, audioPath)
    assert.equal(result.bytes, WAV_BYTES.length)
    assert.equal(result.diarize, true)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(workDir, { recursive: true, force: true })
  }
})

test('labs_transcribe rejects unsupported and missing files', async (t) => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-transcribe-bad-'))
  try {
    const tool = createLabsTranscribeTool({ baseUrl: 'http://127.0.0.1:9', apiKey: '' })

    await assert.rejects(() => tool.execute({ file: '   ' }, {}), /file must not be empty/)
    await assert.rejects(() => tool.execute({ file: path.join(workDir, 'missing.wav') }, {}), /cannot read audio file/)

    const oggPath = path.join(workDir, 'clip.ogg')
    await writeFile(oggPath, Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x00, 0x00, 0x00]))
    await assert.rejects(() => tool.execute({ file: oggPath }, {}), /only MP3 or WAV files are supported/)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})
