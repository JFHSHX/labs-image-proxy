import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
const dir = process.env.INSPIRATION_DATA_DIR || path.join(os.homedir(), 'Downloads', 'dsh-image-gen-inspiration', 'data')
for (const f of ['handraw-style.json', 'awesome-gpt-image-2.json', 'baoyu-compose.json']) {
  const file = dir + '/' + f
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  console.log('=== ' + f + ' size=' + (fs.statSync(file).size / 1024).toFixed(0) + 'KB topKeys=' + Object.keys(j).join(','))
  for (const [k, v] of Object.entries(j)) {
    if (Array.isArray(v)) {
      const first = v[0]
      const desc = (first && typeof first === 'object') ? Object.keys(first).join(',') : typeof first
      console.log('   ' + k + ': n=' + v.length + ' item=' + desc)
      if (first && typeof first === 'object') console.log('      sample: ' + JSON.stringify(first).slice(0, 300))
    } else if (typeof v === 'object' && v !== null) {
      console.log('   ' + k + ': object ' + JSON.stringify(v).slice(0, 200))
    } else {
      console.log('   ' + k + ': ' + String(v).slice(0, 80))
    }
  }
}
