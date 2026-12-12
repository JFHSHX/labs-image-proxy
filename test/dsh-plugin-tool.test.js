import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createLabsImageTool } from '../dsh-go-plugin/lib/tool.js'
import { withResolutionRequirement } from '../dsh-go-plugin/lib/index.js'

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve('http://127.0.0.1:' + address.port)
    })
  })
}

async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 1024 * 1024) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return {}
  }
}

test('labs_image_generate writes returned images to disk', async () => {
  const seen = []
  const server = createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ session: { cookie_configured: true } }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/images/generations') {
      readBody(request).then((body) => {
        seen.push(body)
        const count = Number(body?.n ?? 1)
        const data = []
        for (let index = 0; index < count; index += 1) data.push({ b64_json: PNG_BASE64 })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data }))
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
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-tool-'))

  try {
    const tool = createLabsImageTool({
      baseUrl: origin,
      apiKey: '',
      model: 'test-model',
      size: '16:9',
      outputDir,
    })
    const result = await tool.execute({ prompt: '一只小鸟', n: 2, filename: 'plugin-tool-test.jpg' }, {})

    assert.equal(tool.name, 'labs_image_generate')
    assert.equal(result.count, 2)
    assert.equal(result.model, 'test-model')
    assert.equal(result.size, '16:9')
    assert.deepEqual(result.paths, [
      path.join(outputDir, 'plugin-tool-test-1.png'),
      path.join(outputDir, 'plugin-tool-test-2.png'),
    ])
    assert.deepEqual(result.savedTo, result.paths)
    assert.equal(seen.length, 1)
    assert.equal(seen[0].model, 'test-model')
    assert.equal(seen[0].size, '16:9')
    assert.equal(seen[0].response_format, 'b64_json')
    assert.equal(seen[0].prompt, withResolutionRequirement('一只小鸟'))

    const files = await readdir(outputDir)
    assert.deepEqual(files.sort(), ['plugin-tool-test-1.png', 'plugin-tool-test-2.png'])
    const bytes = await readFile(result.paths[0])
    assert.ok(bytes.length > 0)
  } finally {
    server.close()
    await rm(outputDir, { recursive: true, force: true })
  }
})

test('labs_image_generate rejects invalid n', async () => {
  const tool = createLabsImageTool({ outputDir: await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-tool-invalid-')) })
  await assert.rejects(() => tool.execute({ prompt: 'test', n: 5 }, {}), /n must be an integer/)
})

test('labs_image_generate includes a single user reference image', async () => {
  const seen = []
  const server = createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ session: { cookie_configured: true } }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/images/edits') {
      readBody(request).then((body) => {
        seen.push(body)
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }))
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
  const referenceDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-reference-'))
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-output-'))

  try {
    const referencePath = path.join(referenceDir, 'reference.png')
    const referenceBytes = Buffer.from(PNG_BASE64, 'base64')
    await writeFile(referencePath, referenceBytes)
    const tool = createLabsImageTool({
      baseUrl: origin,
      apiKey: '',
      model: 'test-model',
      size: '16:9',
      outputDir,
    })
    const result = await tool.execute({ prompt: '把参考图改成壁纸', image: referencePath, filename: 'reference-test.jpg' }, {})

    assert.equal(result.referenceCount, 1)
    assert.deepEqual(result.referenceImages, [referencePath])
    assert.deepEqual(result.paths, [path.join(outputDir, 'reference-test.png')])
    assert.equal(seen.length, 1)
    assert.equal(seen[0].prompt, withResolutionRequirement('把参考图改成壁纸'))
    assert.equal(seen[0].size, '16:9')
    assert.equal(seen[0].response_format, 'b64_json')
    assert.ok(String(seen[0].image).startsWith('data:image/png;base64,'))
    assert.ok(String(seen[0].image).includes(PNG_BASE64))

    const referenceAfter = await readFile(referencePath)
    assert.equal(referenceAfter.equals(referenceBytes), true)
    const files = await readdir(outputDir)
    assert.deepEqual(files.sort(), ['reference-test.png'])
  } finally {
    server.close()
    await rm(referenceDir, { recursive: true, force: true })
    await rm(outputDir, { recursive: true, force: true })
  }
})

test('labs_image_generate sends every reference image when images is an array', async () => {
  const seen = []
  const server = createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ session: { cookie_configured: true } }))
      return
    }
    if (request.method === 'POST' && request.url === '/v1/images/edits') {
      readBody(request).then((body) => {
        seen.push(body)
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }))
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
  const referenceDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-reference-'))
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-output-'))

  try {
    const referencePaths = ['one.png', 'two.png'].map((name) => path.join(referenceDir, name))
    await writeFile(referencePaths[0], Buffer.from(PNG_BASE64, 'base64'))
    await writeFile(referencePaths[1], Buffer.from(PNG_BASE64, 'base64'))
    const tool = createLabsImageTool({
      baseUrl: origin,
      apiKey: '',
      model: 'test-model',
      size: '1024x1024',
      outputDir,
    })
    const result = await tool.execute({ prompt: '参考图全部带入', images: referencePaths, n: 1 }, {})

    assert.equal(result.referenceCount, 2)
    assert.deepEqual(result.referenceImages, referencePaths)
    assert.equal(result.paths.length, 1)
    assert.ok(result.paths[0].startsWith(outputDir + path.sep))
    assert.match(path.basename(result.paths[0]), /^labs-agent-.*\.png$/)
    assert.equal(seen.length, 1)
    assert.equal(Array.isArray(seen[0].image), true)
    assert.equal(seen[0].image.length, 2)
    for (const payload of seen[0].image) {
      assert.ok(String(payload).startsWith('data:image/png;base64,'))
      assert.ok(String(payload).includes(PNG_BASE64))
    }
  } finally {
    server.close()
    await rm(referenceDir, { recursive: true, force: true })
    await rm(outputDir, { recursive: true, force: true })
  }
})

test('labs_image_generate rejects more than 4 reference images', async () => {
  const tool = createLabsImageTool({ outputDir: await mkdtemp(path.join(os.tmpdir(), 'labs-plugin-tool-invalid-')) })
  await assert.rejects(
    () => tool.execute({ prompt: 'test', images: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'] }, {}),
    /参考图最多 4 张/
  )
})

test('withResolutionRequirement appends the resolution requirement once', () => {
  const base = '高清城市夜景'
  const first = withResolutionRequirement(base)
  const markers = first.split('\n\n').filter((part) => part.startsWith('Resolution requirement: '))

  assert.equal(markers.length, 1)
  assert.ok(first.startsWith(base + '\n\n'))
  const twice = withResolutionRequirement(first)
  assert.equal(twice, first)
  assert.equal(withResolutionRequirement(''), '')
  assert.equal(withResolutionRequirement('   '), '')
})
