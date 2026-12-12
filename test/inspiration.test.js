import assert from 'node:assert/strict'
import test from 'node:test'
import { loadInspiration, searchInspirationCases, composeBaoyuPrompt, renderBaoyuOptions } from '../dsh-go-plugin/lib/inspiration.js'
import { createLabsInspirationTool } from '../dsh-go-plugin/lib/inspiration-tool.js'

test('inspiration bundle loads 976 reusable cases', async () => {
  const bundle = await loadInspiration()
  assert.equal(bundle.sources.length, 2)
  const total = bundle.sources.reduce((sum, source) => sum + source.cases.length, 0)
  assert.equal(total, 976)
  const handraw = bundle.sources.find((source) => source.id === 'handraw-style')
  assert.equal(handraw.cases.length, 435)
  assert.match(handraw.cases[0].id, /^s-\d{3}$/)
  assert.ok(handraw.cases[0].prompt.includes('主题'))
  const awesome = bundle.sources.find((source) => source.id === 'awesome-gpt-image-2')
  assert.equal(awesome.cases.length, 541)
  assert.ok(awesome.cases.every((item) => item.prompt.length > 0))
  assert.ok(bundle.baoyu.palettes.length === 11 && bundle.baoyu.types.length === 6)
})

test('search matches case-insensitively across title, prompt, category and tags', async () => {
  const bundle = await loadInspiration()
  const zh = searchInspirationCases(bundle, { query: '迪斯科', limit: 5 })
  assert.ok(zh.total > 0)
  assert.ok(zh.hits.length <= 5)
  assert.ok(zh.hits.every((hit) => JSON.stringify(hit).toLowerCase().includes('迪斯科')))

  const en = searchInspirationCases(bundle, { query: 'poster', limit: 3 })
  assert.ok(en.total > 0)

  const byCategory = searchInspirationCases(bundle, { query: '', category: 'Posters & Typography', limit: 100 })
  assert.equal(byCategory.total, 90)

  const byZhCategory = searchInspirationCases(bundle, { query: '', category: '排版 · 信息图', limit: 100 })
  assert.equal(byZhCategory.total, 33)

  const bySource = searchInspirationCases(bundle, { query: '', source: 'handraw-style', limit: 1000 })
  assert.equal(bySource.total, 435)

  const bounded = searchInspirationCases(bundle, { query: '', limit: 999 })
  assert.equal(bounded.hits.length, 20)
  assert.equal(bounded.total, 976)
})

test('baoyu composer assembles a full cover prompt', async () => {
  const bundle = await loadInspiration()
  const options = renderBaoyuOptions(bundle)
  assert.ok(options.includes('宝玉封面作曲家'))
  assert.ok(options.includes('5544'))

  const prompt = composeBaoyuPrompt(bundle, { type: 'hero', palette: 'warm', rendering: 'flat-vector', text: 'title-only', mood: 'balanced', title: '周末读书会' })
  assert.ok(prompt.startsWith('Cover image.'))
  assert.ok(prompt.includes('# Color Scheme'))
  assert.ok(prompt.includes('Title: "周末读书会"'))
  assert.ok(prompt.includes('Warm Orange #ed8936'))

  assert.throws(() => composeBaoyuPrompt(bundle, { type: 'nope', palette: 'warm', rendering: 'flat-vector', text: 'title-only', mood: 'balanced', title: 'x' }), /无效的宝玉维度/)
  assert.throws(() => composeBaoyuPrompt(bundle, { type: 'hero', palette: 'warm', rendering: 'flat-vector', text: 'title-only', mood: 'balanced' }), /title/)
})

test('labs_find_inspiration tool searches, composes and guides to labs_image_generate', async () => {
  const tool = createLabsInspirationTool({})
  assert.equal(tool.name, 'labs_find_inspiration')
  assert.ok(tool.description.includes('before labs_image_generate'))
  assert.ok(tool.description.includes('风格 #123'))

  const search = await tool.execute({ query: '学习卡', limit: 3 })
  assert.equal(search.mode, 'search')
  assert.ok(search.total > 0)
  assert.ok(search.text.includes('命中 ' + search.total + ' 条'))
  assert.ok(search.text.includes('labs_image_generate'))

  const miss = await tool.execute({ query: 'zzzz-not-a-real-style-zzzz' })
  assert.equal(miss.total, 0)
  assert.ok(miss.text.includes('没有命中'))

  const options = await tool.execute({ source: 'baoyu-compose' })
  assert.equal(options.mode, 'baoyu-options')
  assert.ok(options.text.includes('版式 type'))

  const composed = await tool.execute({ compose: { type: 'minimal', palette: 'mono', rendering: 'pixel', text: 'none', mood: 'subtle' } })
  assert.equal(composed.mode, 'baoyu-compose')
  assert.ok(composed.prompt.length > 500)
  assert.ok(composed.text.includes('labs_image_generate'))
})
