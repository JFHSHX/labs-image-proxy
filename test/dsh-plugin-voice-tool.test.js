import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createLabsVoiceTool } from '../dsh-go-plugin/lib/voice-tool.js'

const WAV_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
  0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x44, 0xac, 0x00, 0x00, 0x88, 0x58, 0x01, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61,
  0x00, 0x00, 0x00, 0x00,
])
const WAV_BASE64 = WAV_BYTES.toString('base64')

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

test('labs_voice_generate writes returned audio to disk', async (t) => {
  const seen = []
  const server = createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ session: { cookie_configured: true } }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/audio/speech') {
      readJsonBody(request).then((body) => {
        seen.push(body)
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({
          data: [{
            b64_json: WAV_BASE64,
            format: 'wav',
            content_type: 'audio/wav',
          }],
        }))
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
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-voice-'))

  try {
    const tool = createLabsVoiceTool({
      baseUrl: origin,
      apiKey: '',
      voiceModel: 'labs-mai-voice-2.1',
      voice: 'en-US-Harper',
      style: 'neutral',
      outputDir,
    })
    const result = await tool.execute({ text: '你好，这是语音测试', filename: 'voice-tool-test.mp3' }, {})

    assert.equal(tool.name, 'labs_voice_generate')
    assert.equal(seen.length, 1)
    assert.equal(seen[0].model, 'labs-mai-voice-2.1')
    assert.equal(seen[0].input, '你好，这是语音测试')
    assert.equal(seen[0].voice, 'en-US-Harper')
    assert.equal(seen[0].style, 'neutral')
    assert.equal(seen[0].response_format, 'b64_json')

    assert.equal(result.count, 1)
    assert.equal(result.prompt, '你好，这是语音测试')
    assert.equal(result.model, 'labs-mai-voice-2.1')
    assert.equal(result.voice, 'en-US-Harper')
    assert.equal(result.style, 'neutral')
    assert.equal(result.format, 'wav')
    assert.deepEqual(result.paths, [path.join(outputDir, 'voice-tool-test.wav')])
    assert.ok(result.markdown.startsWith('[Labs voice](<' + path.join(outputDir, 'voice-tool-test.wav') + '>)'))

    const files = await readdir(outputDir)
    assert.deepEqual(files, ['voice-tool-test.wav'])
    const bytes = await readFile(result.paths[0])
    assert.ok(bytes.equals(WAV_BYTES))
    assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(outputDir, { recursive: true, force: true })
  }
})

test('labs_voice_generate rejects empty text', async () => {
  const tool = createLabsVoiceTool({ outputDir: await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-voice-invalid-')) })
  await assert.rejects(() => tool.execute({ text: '   ' }, {}), /text must not be empty/)
})
