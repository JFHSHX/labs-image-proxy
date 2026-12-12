//
// labs_find_inspiration：Agent 自动套用灵感库（976 条提示词 + 宝玉封面作曲家）。
// 触发规则与 dsh-image-gen 插件的 find_inspiration 对齐：每次 labs_image_generate 前，
// 只要用户想要特定画风 / 版式 / 主题色、提到「风格 #123」这类编号、或要参考案例，就先用本工具。
//
import { loadInspiration, searchInspirationCases, renderInspirationHits, renderBaoyuOptions, composeBaoyuPrompt, MAX_COMPOSED_PROMPT_CHARS } from './inspiration.js'

function trimmed(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength)
}

export function createLabsInspirationTool(config = {}) {
  return {
    name: 'labs_find_inspiration',
    description:
      'Search the local inspiration library (976 curated image prompts: 435 hand-drawn style templates + 541 GPT Image 2 cases, plus the Jimbaoyu-style cover composer) and return ready-to-use prompts. '
      + 'Use before labs_image_generate whenever the user wants a specific art style, layout template, or theme color, mentions a numbered style like 风格 #123, or asks for reference or example prompts. '
      + 'Take one hit, replace its placeholder (主题 / 文案 / 品牌名 / [PLACEHOLDER]) with the user\'s content, and pass the result to labs_image_generate. '
      + 'source=baoyu-compose composes a full cover-image prompt from five dimensions (type × palette × rendering × text × mood).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Substring matched case-insensitively against title, prompt, category and style/scene tags; both Chinese and English work. Empty samples the library.',
          maxLength: 120,
        },
        category: {
          type: 'string',
          description: 'Optional exact category name, e.g. 排版 · 信息图 / 单色 · 暖阳大地 / Posters & Typography / UI & Interfaces. Use query first; list categories with an empty query.',
          maxLength: 60,
        },
        source: {
          type: 'string',
          enum: ['all', 'handraw-style', 'awesome-gpt-image-2', 'baoyu-compose'],
          description: 'Restrict to one library: handraw-style (435 hand-drawn templates), awesome-gpt-image-2 (541 cases), baoyu-compose (cover composer), or all (default).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'Max hits to return; defaults to 8.',
        },
        compose: {
          type: 'object',
          description: 'Baoyu composer selection: type, palette, rendering, text, mood, title. Omitted dimensions are randomized; title is required unless text=none.',
          properties: {
            type: { type: 'string', maxLength: 40 },
            palette: { type: 'string', maxLength: 40 },
            rendering: { type: 'string', maxLength: 40 },
            text: { type: 'string', maxLength: 40 },
            mood: { type: 'string', maxLength: 40 },
            title: { type: 'string', maxLength: 200 },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [
        {
          type: 'text',
          text: String(value?.text ?? '灵感库没有可用结果'),
        },
      ],
    },
    timeoutMs: 15000,
    isConcurrencySafe: true,
    execute: async (args) => {
      const bundle = await loadInspiration(config)
      const source = args?.source === undefined ? 'all' : trimmed(args.source, 40)
      const compose = args?.compose !== undefined && args.compose !== null ? args.compose : null

      if (source === 'baoyu-compose' || compose !== null) {
        if (compose === null) {
          return { mode: 'baoyu-options', text: renderBaoyuOptions(bundle) }
        }
        const prompt = composeBaoyuPrompt(bundle, {
          type: trimmed(compose.type, 40),
          palette: trimmed(compose.palette, 40),
          rendering: trimmed(compose.rendering, 40),
          text: trimmed(compose.text, 40),
          mood: trimmed(compose.mood, 40),
          title: trimmed(compose.title, 200),
        })
        return {
          mode: 'baoyu-compose',
          text: '宝玉封面作曲家结果（可直接或微调后传给 labs_image_generate）：\n\n' + prompt,
          prompt: prompt.slice(0, MAX_COMPOSED_PROMPT_CHARS),
        }
      }

      if (source !== 'all' && source !== 'handraw-style' && source !== 'awesome-gpt-image-2') {
        throw new Error('source 必须是 all / handraw-style / awesome-gpt-image-2 / baoyu-compose')
      }

      if (bundle.sources.length === 0) throw new Error('灵感库数据缺失：lib/data/inspiration.json')
      const result = searchInspirationCases(bundle, {
        query: trimmed(args?.query, 120),
        category: trimmed(args?.category, 60),
        source,
        limit: args?.limit === undefined ? undefined : Number(args.limit),
      })
      if (result.total === 0) {
        return {
          mode: 'search',
          total: 0,
          hits: [],
          text: '没有命中。换一个关键词（支持中英文），或用空 query 浏览全库；可用分类示例：' +
            bundle.sources.flatMap((s) => s.categories).slice(0, 12).join(' / '),
        }
      }
      const header = '来源：' + bundle.sources.map((s) => s.label + ' ' + s.totalCases + ' 条').join('，') + '（source=handraw-style / awesome-gpt-image-2 可分别筛选）'
      return {
        mode: 'search',
        total: result.total,
        hits: result.hits,
        text: renderInspirationHits(result, header),
      }
    },
  }
}
