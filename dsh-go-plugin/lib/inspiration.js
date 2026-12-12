//
// 灵感库：976 条可复用出图提示词（435 手绘风格 + 541 GPT Image 2 案例）
// + 宝玉封面作曲家（5544 组合）。数据为 lib/data/inspiration.json 快照，
// 来源 dsh-image-gen 插件的灵感库（handraw-style / awesome-gpt-image-2 / baoyu-skills）。
// 首次使用时读盘并缓存；搜索语义与原插件一致：大小写不敏感子串匹配。
//
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dataFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'inspiration.json')
const DEFAULT_HITS = 8
const MAX_HITS = 20
const MAX_PROMPT_CHARS = 8000
const MAX_TITLE_CHARS = 200
const MAX_CATEGORY_CHARS = 60

let cached = null

export async function loadInspiration() {
  if (cached !== null) return cached
  const raw = JSON.parse(await readFile(dataFile, 'utf8'))
  cached = {
    schemaVersion: raw.schemaVersion ?? 1,
    generatedAt: raw.generatedAt ?? '',
    sources: (Array.isArray(raw.sources) ? raw.sources : []).filter((source) => Array.isArray(source?.cases) && source.cases.length > 0),
    baoyu: raw.baoyu ?? null,
  }
  return cached
}

export function searchInspirationCases(bundle, request) {
  const limit = Math.min(Math.max(Number(request?.limit ?? DEFAULT_HITS) || DEFAULT_HITS, 1), MAX_HITS)
  const query = String(request?.query ?? '').trim().toLowerCase()
  const sourceId = request?.source === undefined || request?.source === '' || request?.source === 'all' ? undefined : String(request.source)
  const category = request?.category === undefined || String(request.category).trim() === '' ? undefined : String(request.category).trim()
  const matches = []
  for (const source of bundle.sources) {
    if (sourceId !== undefined && source.id !== sourceId) continue
    for (const item of source.cases) {
      if (category !== undefined && item.category !== category) continue
      if (query !== '' && ![item.title, item.prompt, item.category, ...item.styles, ...item.scenes].some((value) => String(value).toLowerCase().includes(query))) continue
      matches.push({ sourceId: source.id, sourceLabel: source.label, id: item.id, title: item.title, category: item.category, prompt: item.prompt })
    }
  }
  return { total: matches.length, hits: matches.slice(0, limit) }
}

export function renderInspirationHits(result, extraHeader) {
  const lines = []
  if (typeof extraHeader === 'string' && extraHeader !== '') lines.push(extraHeader)
  lines.push('命中 ' + result.total + ' 条，展示 ' + result.hits.length + ' 条。选一条把它的 prompt 落到你的需求上（替换占位主题 / 文案 / 品牌名），再传给 labs_image_generate。')
  lines.push('')
  for (const hit of result.hits) {
    lines.push('[' + hit.sourceId + ' · ' + hit.category + '] #' + hit.id + ' ' + hit.title)
    lines.push(hit.prompt)
    lines.push('')
  }
  return lines.join('\n')
}

// ---- 宝玉封面作曲家（baoyu-cover-image, MIT） -------------------------------

export function baoyuComposerOptions(bundle) {
  const b = bundle?.baoyu
  if (b === null || b === undefined) throw new Error('灵感库缺少宝玉作曲家数据')
  return {
    types: b.types.map((item) => item.id + ' — ' + item.description),
    palettes: b.palettes.map((item) => item.id + ' — ' + item.tagline),
    renderings: b.renderings.map((item) => item.id + ' — ' + item.tagline),
    textLevels: b.textLevels.map((item) => item.id + ' （' + item.area + '）'),
    moods: b.moods.map((item) => item.id + ' — ' + item.application),
  }
}

export function renderBaoyuOptions(bundle) {
  const options = baoyuComposerOptions(bundle)
  return [
    '宝玉封面作曲家（' + bundle.baoyu.source + '），五维组合共 ' +
      bundle.baoyu.types.length + '×' + bundle.baoyu.palettes.length + '×' + bundle.baoyu.renderings.length +
      '×' + bundle.baoyu.textLevels.length + '×' + bundle.baoyu.moods.length + ' = ' +
      bundle.baoyu.types.length * bundle.baoyu.palettes.length * bundle.baoyu.renderings.length *
      bundle.baoyu.textLevels.length * bundle.baoyu.moods.length + ' 种。',
    '',
    '版式 type：' + options.types.join(' / '),
    '配色 palette：' + options.palettes.join(' / '),
    '绘制 rendering：' + options.renderings.join(' / '),
    '文字 text：' + options.textLevels.join(' / '),
    '氛围 mood：' + options.moods.join(' / '),
    '',
    '再次调用本工具并传 compose：{ type, palette, rendering, text, mood, title }（未填的维度随机），即可拿到完整封面提示词；text 不是 none 时必须给 title。',
  ].join('\n')
}

function pick(list, id) {
  return list.find((item) => item.id === id)
}

function randomId(list) {
  return list[Math.floor(Math.random() * list.length)].id
}

export function composeBaoyuPrompt(bundle, selection) {
  const b = bundle?.baoyu
  if (b === null || b === undefined) throw new Error('灵感库缺少宝玉作曲家数据')
  const chosen = {
    type: pick(b.types, selection?.type ?? randomId(b.types)),
    palette: pick(b.palettes, selection?.palette ?? randomId(b.palettes)),
    rendering: pick(b.renderings, selection?.rendering ?? randomId(b.renderings)),
    textLevel: pick(b.textLevels, selection?.text ?? randomId(b.textLevels)),
    mood: pick(b.moods, selection?.mood ?? randomId(b.moods)),
  }
  for (const [key, value] of Object.entries(chosen)) {
    if (value === undefined) throw new Error('无效的宝玉维度: ' + key)
  }
  const title = String(selection?.title ?? '').trim().slice(0, MAX_TITLE_CHARS)
  const textId = chosen.textLevel.id
  if (textId !== 'none' && title === '') throw new Error('宝玉作曲家：text 为 ' + textId + ' 时必须给 title')

  const palette = chosen.palette
  const swatch = (colors) => colors.map((color) => color.name + ' ' + color.hex).join(', ')
  const primary = palette.colors.filter((color) => color.role.startsWith('Primary'))
  const background = palette.colors.filter((color) => color.role.startsWith('Background'))
  const accent = palette.colors.filter((color) => color.role.startsWith('Accent'))
  const textElements = textId === 'none'
    ? 'No text elements; the full area stays visual.'
    : [
        'Title: \"' + title + '\"',
        ...(textId === 'title-subtitle' || textId === 'text-rich' ? ['Subtitle: derive one short supporting line from the title'] : []),
        ...(textId === 'text-rich' ? ['Tags: derive 2-3 keyword badges from the title'] : []),
      ].join('\n')
  const pairNote = palette.pairs === undefined ? '' : '\n- Duotone pair: pick ONE dominant two-color pair from ' + palette.pairs.map((pair) => pair.name + ' (' + pair.a + ' + ' + pair.b + ')').join('; ')

  return [
    'Cover image.',
    '',
    '# Visual Design',
    '- Type: ' + chosen.type.id + ' — ' + chosen.type.composition + ',',
    '- Palette: ' + palette.id + ' (' + palette.tagline + '),',
    '- Rendering: ' + chosen.rendering.id + ' — ' + chosen.rendering.tagline + ',',
    '- Text level: ' + textId + ' (' + chosen.textLevel.area + '),',
    '- Mood: ' + chosen.mood.id + ' — ' + chosen.mood.application + ',',
    '',
    '# Text Elements',
    textElements,
    '',
    '# Composition',
    '- Type composition: ' + chosen.type.composition + ',',
    '- Layout: generous whitespace (40-60% breathing room); one dominant focal point with 1-2 supporting elements plus decorative accents; main visual centered or slightly left, reserving the right side for the title when included.',
    '- Decorative: ' + palette.decorativeHints.join('; ') + ',',
    '',
    '# Color Scheme',
    '- Primary: ' + swatch(primary) + ',',
    '- Background: ' + swatch(background) + ',',
    '- Accent: ' + swatch(accent) + pairNote + ',',
    '- Mood adjustment: ' + chosen.mood.application + ',',
    '- Color constraint: Color values (#hex) and color names are rendering guidance only — do NOT display color names, hex codes, or palette labels as visible text in the image.',
    '',
    '# Rendering Notes (' + chosen.rendering.id + ')',
    '- Lines: ' + chosen.rendering.lines.join('; ') + ',',
    '- Texture: ' + chosen.rendering.texture.join('; ') + ',',
    '- Depth: ' + chosen.rendering.depth.join('; ') + ',',
    '- Elements: ' + chosen.rendering.elements.join('; ') + ',',
    '',
    '# Core Principles',
    '- Ample whitespace, highlight the core message, avoid cluttered layouts.',
    '- Simplified silhouettes for any characters — no realistic human faces or bodies.',
    '- Icon-based vocabulary: represent concepts with simple, recognizable icons.',
  ].join('\n')
}

export const INSPIRATION_SOURCE_IDS = ['handraw-style', 'awesome-gpt-image-2']
export const MAX_COMPOSED_PROMPT_CHARS = MAX_PROMPT_CHARS
export const MAX_COMPOSER_CATEGORY_CHARS = MAX_CATEGORY_CHARS
