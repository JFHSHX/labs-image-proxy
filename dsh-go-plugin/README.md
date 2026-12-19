# local-labs-image-proxy

dsh-go 原生小插件：在手机 App 里调用本机的 [labs-image-proxy](../README.md)。

> **状态（2026-12-19）**：DSH 接入已迁移到 MCP bundle [`@local/labs-mcp`](../dsh-mcp-bundle/docs/DETAIL.md)，本插件已从 App profile 摘除。`lib/` 代码仍是 MCP 服务 [`mcp/server.mjs`](../mcp/server.mjs) 的工具实现；下方安装方式保留为备用（需要原生胶囊 / 面板 UI 时使用）。

- 输入框上方胶囊：**出图**（读取当前输入框草稿，生成后复制图片 Markdown，不自动发送）。
- 输入框上方状态条：**出图面板**（点一下打开面板）。
- 面板：显示本地代理状态、模型、最近一次提示词和生成的图片。
- Agent 工具：`labs_image_generate`（参数 `prompt`、可选 `model` / `size` / `n` / `filename` / `image` / `images`；如果用户消息里带了参考图，必须通过 `image` 或 `images` 原样带上，最多 4 张；成功返回 `savedTo`、`paths`、`referenceCount`、`referenceImages` 和图片 Markdown）。
- Agent 工具：`labs_find_inspiration`（灵感库自动套用，见下）。
- Agent 工具：`labs_voice_generate`（MAI-Voice-2.1 语音合成，见下）。

默认走本机代理 `http://127.0.0.1:8789`。点「出图」时如果服务没启动，插件会自动执行 `../start.sh` 拉起服务；20 秒内没起来会提示启动失败。

## 灵感库（labs_find_inspiration）

- 数据在 `lib/data/inspiration.json`（约 1.3MB 快照，首次调用时读盘缓存）：
  - `handraw-style` 手绘风格图鉴 435 条中文模板（上游 yang0/handraw-style），每条带「主题：……」占位符；
  - `awesome-gpt-image-2` GPT Image 2 案例库 541 条（上游 freestylefly/awesome-gpt-image-2）；
  - `baoyu-compose` 宝玉封面作曲家（JimLiu/baoyu-skills，MIT）：版式×配色×绘制×文字×氛围 6×11×7×4×3=5544 组合。
- 触发规则（写在工具描述里）：每次 `labs_image_generate` 之前，只要用户想要特定画风、版式模板、主题色，提到「风格 #123」这类编号，或要参考案例，就先用本工具查一条，替换占位内容后再出图。
- 参数：`query`（中英文子串，匹配标题/提示词/分类/风格标签，空则抽样）、`category`（精确分类，如 `排版 · 信息图`、`Posters & Typography`）、`source`（all / handraw-style / awesome-gpt-image-2 / baoyu-compose）、`limit`（1-20，默认 8）、`compose`（宝玉五维选择，未填维度随机）。
- 重新生成数据：`node scripts/build-inspiration-bundle.mjs`（读取 `/sdcard/Download/DSH-Go/dsh-image-gen-inspiration/data/` 下的快照）。
- 测试：`node --test test/inspiration.test.js`。
- 出图分辨率：提示词原样透传，不追加任何分辨率 / 清晰度要求；上游没有已验证的强制高像素参数，最终像素以上游返回为准。

安装：

```bash
dsh plugin --profile web add /root/workspace/labs-image-proxy/dsh-go-plugin
```

检查：

```bash
node /root/.dsh/skills/dsh-go-plugin/kit/bin/check.mjs /root/workspace/labs-image-proxy/dsh-go-plugin --load
```

Agent 工具调用示例：
- 「用 labs_image_generate 生成一只站在枝头上的彩色小鸟，16:9，n=1」。用户消息附带参考图时，必须让 Agent 读取消息中的参考图并用 `image` 传入单张，或用 `images` 数组传入多张（最多 4 张），不要只发文字提示词。工具默认把 PNG 保存到 `/sdcard/Download/DSH-Go/`，成功后的 `paths` 需要传给 `present_image`。
- 「按风格 #123 出一张猫的手绘小漫画」→ Agent 先调 `labs_find_inspiration({ query: '风格 #123', source: 'handraw-style' })`，把命中 prompt 里的「主题：……」换成猫，再调 `labs_image_generate`。
- 「做一张技术分享封面」→ 先 `labs_find_inspiration({ source: 'baoyu-compose' })` 看五维选项，再传 `compose` 拿完整提示词。

改动 `lib/index.js`、`lib/tool.js`、`lib/voice-tool.js` 或新增 `lib/` 文件后，需要在 App 的「引擎」页重启引擎；改动 `package.json` 会自动重读。

## 语音合成（labs_voice_generate）

- 使用上游模型 `mai-voice-2-1`；网关模型名固定为 `labs-mai-voice-2.1`。工具请求 `/v1/audio/speech`，`response_format` 固定 `b64_json`。Labs 私有 artifact 地址会返回 403，代理会先创建 `/api/share` 分享链接再下载，所以真实可用音频依赖分享链路。
- 参数：`text`（必填，要朗读的文本，≤8000 字符）、可选 `model` / `voice` / `style` / `filename`；缺省用 `lib/index.js` 的 `resolveSettings()`，即环境变量或配置 `LABS_VOICE` / `LABS_STYLE` / `LABS_VOICE_MODEL`，默认 `en-US-Harper` + `neutral`。
- `voice` 与 `style` 由代理组成 `[voice_style]` 发送给 Labs（MAI Voice 2.1 用下划线；旧 voice-2 用冒号）；可用音色来自 `https://labs.microsoft.ai/model-assets/azure_3p_voice_2_1_settings.json`（`zh-CN` 有 `zh-CN-Bo/Grant/Harper/Lan/Mei/Wei`，`en-US` 有 `en-US-Ethan/Grant/Harper/Iris/Jasper/Olivia/Sage` 等；风格如 `neutral`、`joyful`、`narration`、`news`、`whispering`）。
- 输出按 `content_type` / `format` / 音频嗅探选择扩展名（`.mp3` / `.wav` / `.m4a` / `.ogg` / `.flac` / `.webm` / `.aac`），保存在配置的输出目录，默认 `/sdcard/Download/DSH-Go/`；`filename` 只取主文件名，扩展名由工具决定。
- 返回 `{ savedTo, paths, markdown, count, model, voice, style, format, prompt }`；成功后的 `paths` 是**音频文件**，给用户时应作为文件/音频提供，不要调用 `present_image`。
- 测试：`node --test test/dsh-plugin-voice-tool.test.js`（假网关，不访问上游）。
