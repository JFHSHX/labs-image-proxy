// Real transcription smoke test for the Labs MCP server (needs gateway + cookie).
// Usage: node mcp/test-transcribe.mjs [path/to/audio.wav|mp3]
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const { LATEST_PROTOCOL_VERSION } = await import('@modelcontextprotocol/server')

const audioFile = process.argv[2]
if (!audioFile) {
  console.error('usage: node mcp/test-transcribe.mjs <path/to/audio.wav|mp3>')
  process.exit(1)
}

const child = spawn(process.execPath, [path.join(here, 'server.mjs')], {
  cwd: path.resolve(here, '..'),
  stdio: ['pipe', 'pipe', 'inherit'],
})

let buffer = ''
const pending = new Map()
child.stdout.on('data', (chunk) => {
  buffer += chunk.toString('utf8')
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    const message = JSON.parse(line)
    const resolve = pending.get(message.id)
    if (resolve) { pending.delete(message.id); resolve(message) }
  }
})

let nextId = 1
function request(method, params, timeoutMs = 240000) {
  const id = nextId++
  const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout: ' + method)), timeoutMs)
    pending.set(id, (message) => { clearTimeout(timer); resolve(message) })
    child.stdin.write(payload)
  })
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
}

try {
  await request('initialize', {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'labs-transcribe-test', version: '0.0.1' },
  })
  notify('notifications/initialized', {})

  const list = await request('tools/list', {})
  const names = (list.result?.tools ?? []).map((tool) => tool.name)
  console.log('tools:', names.join(', '))
  if (!names.includes('labs_transcribe')) throw new Error('labs_transcribe not registered')

  console.log('calling labs_transcribe on', audioFile)
  const res = await request('tools/call', { name: 'labs_transcribe', arguments: { file: audioFile } })
  if (res.error) throw new Error(JSON.stringify(res.error))
  const text = (res.result?.content ?? []).map((block) => block.text ?? '').join('\n')
  console.log('== result ==')
  console.log(text.slice(0, 1500))
  if (res.result?.isError) process.exitCode = 1
} catch (error) {
  console.error('TEST FAILED:', error.message)
  process.exitCode = 1
} finally {
  child.kill()
}
