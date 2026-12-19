// Standalone stdio smoke test for the Labs MCP server (no DSH needed).
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const { LATEST_PROTOCOL_VERSION } = await import('@modelcontextprotocol/server')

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
function request(method, params, timeoutMs = 90000) {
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
  const init = await request('initialize', {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'labs-smoke-test', version: '0.0.1' },
  })
  console.log('== initialize ==')
  console.log(JSON.stringify(init.result ?? init.error, null, 1).slice(0, 800))
  notify('notifications/initialized', {})

  const list = await request('tools/list', {})
  console.log('== tools/list ==')
  const tools = list.result?.tools ?? []
  console.log(tools.map((tool) => tool.name).join(', '))
  const imageTool = tools.find((tool) => tool.name === 'labs_image_generate')
  console.log('image schema keys:', JSON.stringify(Object.keys(imageTool?.inputSchema ?? {})))
  console.log('image required:', JSON.stringify(imageTool?.inputSchema?.required ?? null))

  const insp = await request('tools/call', { name: 'labs_find_inspiration', arguments: { query: '水彩', limit: 2 } })
  console.log('== labs_find_inspiration ==')
  console.log(JSON.stringify(insp.result ?? insp.error, null, 1).slice(0, 1200))

  const status = await request('tools/call', { name: 'labs_status', arguments: {} })
  console.log('== labs_status ==')
  console.log(JSON.stringify(status.result ?? status.error, null, 1).slice(0, 800))
} catch (error) {
  console.error('TEST FAILED:', error.message)
  process.exitCode = 1
} finally {
  child.kill()
}
