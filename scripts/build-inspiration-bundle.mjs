// Build dsh-go-plugin/lib/data/inspiration.json from the extracted dsh-image-gen snapshots.
// Source of truth: the extracted dsh-image-gen snapshot directory (INSPIRATION_DATA_DIR/*.json)
// (see the extraction report in that directory).
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const SRC = process.env.INSPIRATION_DATA_DIR || path.join(os.homedir(), 'Downloads', 'dsh-image-gen-inspiration', 'data')
const OUT = path.resolve(fileURLToPath(import.meta.url), '../../dsh-go-plugin/lib/data/inspiration.json')

function cleanCase(item, withUrl) {
  const result = {
    id: String(item.id),
    title: String(item.title ?? ''),
    prompt: String(item.prompt ?? ''),
    category: String(item.category ?? ''),
    styles: Array.isArray(item.styles) ? item.styles.slice(0, 12) : [],
    scenes: Array.isArray(item.scenes) ? item.scenes.slice(0, 12) : [],
  }
  if (item.featured === true) result.featured = true
  if (item.sourceLabel) result.sourceLabel = String(item.sourceLabel)
  if (withUrl && item.sourceUrl) result.sourceUrl = String(item.sourceUrl)
  return result
}

function cleanSource(raw, meta) {
  return {
    id: meta.id,
    label: meta.label,
    repository: String(raw.repository ?? ''),
    version: meta.version,
    updatedAt: meta.updatedAt,
    categories: Array.isArray(raw.categories) ? raw.categories : [],
    styles: Array.isArray(raw.styles) ? raw.styles : [],
    scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
    totalCases: raw.cases.length,
    cases: raw.cases.map((item) => cleanCase(item, meta.withUrl)),
  }
}

const handraw = JSON.parse(fs.readFileSync(path.join(SRC, 'handraw-style.json'), 'utf8'))
const awesome = JSON.parse(fs.readFileSync(path.join(SRC, 'awesome-gpt-image-2.json'), 'utf8'))
const baoyu = JSON.parse(fs.readFileSync(path.join(SRC, 'baoyu-compose.json'), 'utf8'))

const bundle = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  sources: [
    cleanSource(handraw, { id: 'handraw-style', label: '手绘风格图鉴', version: '50998b0', updatedAt: '2026-09-27T14:24:28+08:00', withUrl: false }),
    cleanSource(awesome, { id: 'awesome-gpt-image-2', label: 'GPT Image 2 案例库', version: 'c7d2939', updatedAt: '2026-08-28T10:24:55Z', withUrl: true }),
  ],
  baoyu: {
    source: String(baoyu.source ?? 'JimLiu/baoyu-skills baoyu-cover-image (MIT)'),
    types: baoyu.types,
    palettes: baoyu.palettes,
    renderings: baoyu.renderings,
    textLevels: baoyu.textLevels,
    moods: baoyu.moods,
  },
}

fs.writeFileSync(OUT, JSON.stringify(bundle))
const stats = fs.statSync(OUT)
console.log('wrote', OUT, (stats.size / 1024).toFixed(0) + 'KB')
for (const s of bundle.sources) console.log('  ' + s.id + ': ' + s.totalCases + ' cases, categories=' + s.categories.length + ', styles=' + s.styles.length)
console.log('  baoyu dims: ' + bundle.baoyu.types.length + 'x' + bundle.baoyu.palettes.length + 'x' + bundle.baoyu.renderings.length + 'x' + bundle.baoyu.textLevels.length + 'x' + bundle.baoyu.moods.length)
