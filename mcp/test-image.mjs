// Real generation test: calls labs_image_generate over stdio MCP.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const child = spawn(process.execPath, [path.join(here, 'server.mjs')], { cwd: path.resolve(here, '..'), stdio: ['pipe', 'pipe', 'inherit'] })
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
function request(method, params, timeoutMs = 230000) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout: ' + method)), timeoutMs)
    pending.set(id, (message) => { clearTimeout(timer); resolve(message) })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
}
try {
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'labs-image-test', version: '0.0.1' } })
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n')
  const started = Date.now()
  const result = await request('tools/call', { name: 'labs_image_generate', arguments: { prompt: '一只坐在窗台上晒太阳的橘猫，水彩风格', n: 1, filename: 'labs-mcp-smoke' } })
  console.log('elapsed:', ((Date.now() - started) / 1000).toFixed(1) + 's')
  console.log(JSON.stringify(result.result ?? result.error, null, 1).slice(0, 1500))
} catch (error) {
  console.error('TEST FAILED:', error.message)
  process.exitCode = 1
} finally {
  child.kill()
}
