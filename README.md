# labs-image-proxy

把 [MAI Labs](https://labs.microsoft.ai/?model=mai-image-2-7) 的图像生成网页流程适配为本地 OpenAI 兼容图像 API，并支持 [MAI-Voice-2.1](https://labs.microsoft.ai/?model=mai-voice-2-1) 网页语音合成与 [MAI-Transcribe-2.5](https://labs.microsoft.ai/?model=mai-transcribe-2-5) 语音转文字。

- Node.js 22+，原生 ESM，零 npm 运行时依赖。
- 文生图、最多 4 张参考图的图生图。
- 语音合成（MAI-Voice-2.1），URL / `b64_json` 输出。
- 语音转文字（MAI-Transcribe-2.5），`/v1/audio/transcriptions` 兼容 OpenAI Whisper 用法。
- URL / `b64_json` 输出，可选本地 Bearer 鉴权。
- 默认仅监听 `127.0.0.1:8789`，不使用无头浏览器。
- DSH 接入：stdio MCP 服务 `mcp/server.mjs` + Cordis bundle `@local/labs-mcp`，注册 5 个 `mcp__labs__*` 工具。

> **登录要求（已实测）**：Labs 图像生成需要有效登录态。匿名创建会话返回 HTTP 401，公开配置里的 `viewer.canCall=true` 不代表匿名生成权限。
>
> **验证状态**：2026-12-05 已用配置的登录 Cookie 完成真实生成，文生图成功下载 1024×1024 PNG；图生图请求 `16:9` 成功下载 1360×768 PNG；2026-12-19 刷新 Cookie 后经 MCP 链路复测，真实出图成功。详见 [协议记录](docs/upstream-protocol.md)。

## 配置

```bash
cp .env.example .env
chmod 600 .env
```

在浏览器打开并登录 MAI Labs，完成可能出现的年龄、条款和图片上传确认。然后从开发者工具中复制 **labs.microsoft.ai 请求的完整 Cookie 请求头**，写入：

```dotenv
LABS_COOKIE=在这里填入完整Cookie
```

Cookie 是登录凭据。不要发到聊天、提交 Git、写入日志或分享给第三方；本项目也不会将它写入记忆。Cookie 失效后更新 `.env` 并重启，或直接换用下面「登录保活」里的自动接管。

其他环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ADDR` / `PORT` | `127.0.0.1` / `8789` | 本地监听地址 |
| `LABS_BASE_URL` | `https://labs.microsoft.ai` | 上游地址，测试时可指向假服务 |
| `LABS_TIMEOUT` | `300000` | 单次上游请求超时，毫秒 |
| `PROXY_API_KEY` | 空 | 设置后，API 请求需 `Authorization: Bearer <key>` |

登录保活 / 换 cookie（无需重启和手改 `.env`）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `LABS_ENV_FILE` | `.env` | 应用新 cookie 时写回哪个文件 |
| `LABS_COOKIE_SOURCES` | `Cookie.txt` | 监听的导出文件，多个用 `;` 分隔，**整串要加单引号**（否则 `start.sh` 源码 `.env` 时会被分号截断） |
| `LABS_SESSION_POLL_SECONDS` | `15` | 监听间隔 |
| `LABS_KEEPALIVE_MINUTES` | `20` | 探测/保活间隔（只能观察，实测不能真正续期） |

语音与转写相关环境变量（插件 / MCP 工具读取，非网关必需）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `LABS_VOICE_MODEL` | `labs-mai-voice-2.1` | 默认语音模型 |
| `LABS_VOICE` | `en-US-Harper` | 默认音色（MAI Voice 2.1 标签 `[voice_style]` 的 voice 部分） |
| `LABS_STYLE` | `neutral` | 默认风格（同一个标签的 Style 部分） |
| `LABS_TRANSCRIBE_MODEL` | `labs-mai-transcribe-2.5` | 默认转写模型 |

## 启动与检查

```bash
./start.sh
# 或 npm start

npm test
npm run check
```

## API

| 端点 | 说明 |
|---|---|
| `GET /healthz` | 服务状态及是否已配置 Cookie，不验证 Cookie 是否有效 |
| `GET /v1/models` | OpenAI 模型列表 |
| `POST /v1/images/generations` | 文生图 |
| `POST /v1/images/edits` | 图生图，multipart 或 JSON |
| `POST /v1/audio/speech` | 语音合成，模型固定为 `labs-mai-voice-2.1` |
| `POST /v1/audio/transcriptions` | 语音转文字，模型固定为 `labs-mai-transcribe-2.5`，multipart 或 JSON |
| `GET /session` | 登录态快照（`state` / cookie 元数据，不含值） |
| `POST /session/refresh` | 热替换 cookie：body `{ cookie, source?, persist? }`，并立即探测一次 |

公开模型：

> 出图分辨率：提示词原样透传，不追加任何分辨率 / 清晰度要求；上游 Labs 目前只接受 `aspectRatio`，最终像素仍以上游返回为准。

| 对外模型 | Labs 上游 ID |
|---|---|
| `labs-mai-image-2.7`（默认） | `mai-image-2-7` |
| `labs-mai-image-2.7-flash` | `mai-image-2-7-flash` |
| `labs-mai-voice-2.1` | `mai-voice-2-1` |
| `labs-mai-transcribe-2.5` | `mai-transcribe-2-5` |

语音合成模型只有 `labs-mai-voice-2.1`，对应上游 `mai-voice-2-1`；网关拒绝其他模型，避免把语音请求发给图像模型。转写同理，只接受 `labs-mai-transcribe-2.5`。

文生图示例：

```bash
node -e 'fetch("http://127.0.0.1:8789/v1/images/generations",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({prompt:"A tiny orange cat sleeping on a wooden desk",n:1,size:"1024x1024",response_format:"b64_json"})}).then(r=>r.text()).then(console.log)'
```

编辑接口支持 multipart 的 `image`、重复 `image`、`image[]`，以及 JSON 的 data URL / Base64 `image` 字符串或数组。参考图限 JPEG、PNG、WebP，最多 4 张。

尺寸映射：`16:9`、`4:3`、`1:1`、`3:4`、`9:16`，以及对应的常见 OpenAI 像素尺寸。客户端把比例作为 `aspectRatio` 发给上游。2026-12-05 实测：文生图 `1024x1024` 生成 1024×1024 PNG；图生图 `16:9` 生成 1360×768 PNG。其他比例的最终像素仍需继续实测。

`n` 为 1–4，表示从同一次 Labs 任务返回的图片中取前 N 张；不会为凑数量重复生成或绕过额度。

### 语音合成

调用一次语音合成时，实际上游依次为：

1. `conversations.create`（title 取文本前 80 字符）
2. `conversations.addPromptAndInitResponse`（text 为 `[voice_style] 文本`，`lastMessageId` 为 `null`）
3. `/api/chat/stream`（不带 `generateImage` / `aspectRatio`）
4. 对 SSE 里 `audio` 事件指向的模型消息调用 `POST /api/share`，再用 `GET /api/share/<id>` 读取 `/api/shared-artifacts/...` 分享地址
5. 若 `response_format` 不是 `url`，下载该分享音频地址

`conversations.create` 的 modelId 使用上游模型 ID（`mai-voice-2-1`），代理统一通过 `canonicalModel()` / `resolveModel()` 在 `labs-mai-voice-2.1` 与 `mai-voice-2-1` 间转换。

语音请求体：`model` 固定为 `labs-mai-voice-2.1`，`input` / `text` 为要朗读的文本（≤32000 字符），`voice` 与 `style` 默认 `en-US-Harper` 与 `neutral`；`response_format` 支持 `mp3`（默认）、`url`、`b64_json`。`voice` 与 `style` 会按 MAI Voice 2.1 网页约定组成 `[voice_style]` 前缀追加到文本前（`voiceTag()` / `buildVoicePrompt()` 只允许字母、数字、空格、下划线和连字符，禁止换行、方括号和冒号）。返回 `data[]` 为 `[{ b64_json, format, content_type }]`，`format` 与 `content_type` 按实际音频嗅探结果返回，未知时回落 `mp3`。音频下载上限 50 MiB，并复用与图片相同的重定向与来源校验。

语音合成示例：

```bash
node -e 'fetch("http://127.0.0.1:8789/v1/audio/speech",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({model:"labs-mai-voice-2.1",input:"你好，这是 MAI Voice 2.1 的测试",voice:"zh-CN-Mei",style:"neutral",response_format:"b64_json"})}).then(r=>r.json()).then(r=>console.log(r.data[0].format,r.data[0].b64_json.length))'
```

可用音色与风格见 [上游协议记录](docs/upstream-protocol.md) 的语音章节；完整使用指南见 [MAI Voice 2.1 使用指南](docs/voice-usage.md)。

### 语音转文字

`POST /v1/audio/transcriptions` 兼容 OpenAI Whisper 接口，接受两种请求：

- **multipart/form-data**：`file` 字段（MP3 或 WAV，≤10 MiB），可带 `model`、`diarize`、`hotwords`、`transcript_mode`、`response_format`
- **JSON**：`file` 为 data URL（`data:audio/wav;base64,...`）或裸 Base64，可带 `file_name`、`model`、`diarize`、`hotwords`、`transcript_mode`、`response_format`

参数：`transcript_mode` 为 `verbatim`（默认，逐字转写）或 `clean`（整理版）；`diarize: true` 开启说话人分离；`hotwords`（≤1000 字符）提升专有名词识别；`response_format` 为 `json`（默认，返回 `text`）、`verbose_json`（另含 segments / rich_transcription）或 `text`（纯文本）。

调用一次转写时，实际上游依次为：

1. `conversations.create`（title 为 `Audio transcription - <日期>`）
2. `conversations.addAudioPromptAndInitResponse`（音频 Base64 + MIME + 文件名）
3. `/api/chat/stream`（带 `transcribeOptions`；不走 share/download，文本直接从 SSE 收集）

> **首次使用需同意一次语音生物识别声明**：上游对音频上传要求确认 biometric/consent notice（图像与语音合成不需要）。在网页上传任意音频并点「Continue」，或带 Cookie 运行 `node scripts/accept-audio-consent.js` 同意一次即可；代理不会自动代为接受。

语音转文字示例（用前面语音合成生成的 wav 作输入）：

```bash
node -e 'const fs=require("fs");const b=fs.readFileSync("你的测试音频.wav").toString("base64");fetch("http://127.0.0.1:8789/v1/audio/transcriptions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({file:"data:audio/wav;base64,"+b,file_name:"test.wav"})}).then(r=>r.json()).then(console.log)'
```

完整使用文档见 [MAI-Transcribe-2.5 使用指南](docs/transcribe-usage.md) 与 [零基础教程](docs/TUTORIAL.md)。

## 登录保活与换 cookie

Labs 登录是 Azure App Service Easy Auth 的不透明 session（实测约 7–8 小时有效，浏览器关闭即掉，设备码 / `/.auth/login/aad` / `/.auth/refresh` 都无法脚本化续期）。代理内置维护层：每 20 分钟用 `GET /.auth/me` 探测一次，每 15 秒监视一次导出的 cookie 文件，发现变化就自动应用到内存并写回 `.env`，全程不重启、不手改文件；也可用 `POST /session/refresh` 或 `node scripts/refresh-cookie.js <导出文件>` 手动推送。细节与实测结论见 [登录保活流程](docs/session-maintenance.md)。

## 为什么返回分享链接

当前登录态下，Labs 的私有 artifact 地址 `/api/artifacts/...` 对 API 请求返回 403。客户端因此对每张返回图片调用一次 `POST /api/share`，再用 `GET /api/share/<id>` 读取 `/api/shared-artifacts/...` 地址。所以本代理返回的图片 URL 是**分享制品地址**，知道链接即可访问，不要把返回 URL 当作私密内容。

调用一张 `n=1` 的图片时，实际上游依次为：

1. `conversations.create`
2. `conversations.addPromptAndInitResponse`
3. `/api/chat/stream`
4. `/api/share`
5. `/api/share/<id>`
6. 下载 `/api/shared-artifacts/...`

## 错误与安全

- 未配置或 Cookie 失效：401 `authentication_required`。
- 登录外的法律、年龄或图片同意步骤：403 `labs_access_forbidden`，请在浏览器完成后重试。
- 参考附件触发生物识别告知未确认：451 `labs_biometric_notice_required`，请先在浏览器完成 biometric/consent notice 后重试（语音上传也可主动运行 `node scripts/accept-audio-consent.js` 一次性同意）；代理不会自动代为接受。
- 原始 artifact 下载返回 403 时，若分享创建或分享详情也失败，会返回明确的 `share` 阶段错误。
- 上游限流：429 `rate_limited`，保留可用的 `Retry-After`。
- 不会自动登录，不绕过验证码、年龄门、法律确认或限流。
- Cookie 只发往 Labs 基础源；跨源图片下载不会携带 Cookie。
- 请求体限 20 MiB，图片下载限 25 MiB，并检查图片类型、重定向和明显的私网地址。
- Labs 是实验性预览服务，网页协议可能随时改变。不要把代理公开暴露到公网。

## DSH 接入（MCP，当前方式）

DSH App 通过 stdio MCP 服务接入本代理：`mcp/server.mjs` 复用 `dsh-go-plugin/lib/` 的工具实现，注册 5 个工具（在 App 里以 `mcp__labs__*` 出现）：

| 工具 | 说明 |
|---|---|
| `labs_image_generate` | 文生图 / 参考图生图（最多 4 张参考图），PNG 保存到配置的输出目录（环境变量 `LABS_OUTPUT_DIR`） |
| `labs_voice_generate` | 文本转语音（MAI-Voice-2.1），音频保存到同一目录 |
| `labs_transcribe` | 语音转文字（MAI-Transcribe-2.5），传入本地 MP3/WAV 路径（≤10 MiB），返回转写文本 |
| `labs_find_inspiration` | 本地灵感库检索（435 手绘风格 + 541 GPT Image 2 案例 + 封面合成器） |
| `labs_status` | 网关健康检查、Cookie 配置状态与默认模型参数 |

- `dsh-mcp-bundle/` 是 Cordis bundle `@local/labs-mcp`，通过官方 `@deepseek-ai/dsh-mcp-client` 以 stdio 拉起服务；已装入 web profile（`link:` 指向本目录），安装即生效，无需重启。重建 bundle：`bash mcp/make-bundle.sh`。
- 首次调用工具时自动执行 `./start.sh` 拉起网关（`127.0.0.1:8789`）。
- Cookie 续期：配置自动续期后（一次 VNC 有头登录，见 [TUTORIAL](docs/TUTORIAL.md) 6.4 节），网关过期时自动无头静默 SSO 刷新，无需手动处理；手动兜底：浏览器重新登录 labs.microsoft.ai 并导出 Cookie 到 `Cookie.txt`（网关自动读取），或运行 `node scripts/refresh-cookie.js <导出文件>`。
- 转写工具首次使用前需同意一次语音生物识别声明：`node scripts/accept-audio-consent.js`（或在网页上传任意音频并点「继续」）。
- MCP 服务依赖 `@modelcontextprotocol/server`（node_modules 已装 2.2.0，未写入 package.json；缺失时 `npm i @modelcontextprotocol/server`）。网关本身仍零依赖。
- 工具参数与返回值的完整说明见 [dsh-go-plugin/README.md](dsh-go-plugin/README.md)。

## dsh-go 原生插件（备用）

> 2026-12-19 起 DSH 接入已迁移到上面的 MCP bundle，原生插件 `local-labs-image-proxy` 已从 App profile 摘除（避免将来版本修复后与 MCP 工具重名冲突）。`dsh-go-plugin/` 代码保留：`lib/` 仍是 MCP 服务的工具实现。

`dsh-go-plugin/` 是一个本地 dsh-go 原生插件，用来在手机 App 里调用本代理，不需要把服务暴露到公网；需要原生 UI（出图胶囊、面板）时可重新安装：

- 输入框上方胶囊：**出图**（读取当前输入框草稿，生成后复制图片 Markdown，不自动发送）。
- 输入框上方状态条：**出图面板**（点一下打开面板）。
- 面板：显示本地代理状态、模型、最近一次提示词和生成的图片。
- Agent 工具：`labs_image_generate`（参数 `prompt`、可选 `model` / `size` / `n` / `filename` / `image` / `images`；如果用户消息里带了参考图，必须通过 `image` 或 `images` 原样带上，最多 4 张；成功返回 `savedTo`、`paths`、`referenceCount`、`referenceImages` 和图片 Markdown）。
- Agent 工具：`labs_voice_generate`（参数 `text`、可选 `model` / `voice` / `style` / `filename`；成功返回 `savedTo`、`paths`、`format`、`voice`、`style` 和音频 Markdown `[Labs voice](<绝对路径>)`；生成的是音频文件，不要传给 `present_image`）。

安装：

```bash
dsh plugin --profile web add <项目绝对路径>/dsh-go-plugin
```

插件默认走 `http://127.0.0.1:8789`。点「出图」时如果服务没启动，插件会自动执行 `./start.sh` 拉起服务；20 秒内没起来会提示启动失败。它会读取本项目的 `.env` 获取 `PROXY_API_KEY`；没有该文件时，只显示服务未配置的提示。生成的图片保存在 `dsh-go-plugin/assets/labs-latest.png`，该文件默认不入 Git。

Agent 工具调用示例：让 Agent “用 labs_image_generate 生成一只站在枝头上的彩色小鸟，16:9，n=1”。用户消息附带参考图时，必须让 Agent 读取消息中的参考图并用 `image` 传入单张，或用 `images` 数组传入多张（最多 4 张），不要只发文字提示词。工具默认把 PNG 保存到配置的输出目录（环境变量 `LABS_OUTPUT_DIR`，缺省为个人下载目录），成功后的 `paths` 需要传给 `present_image`。插件源码改动后，需要在 App 的「引擎」页重启引擎。

## 范围

本项目提供独立反代，附带 DSH MCP 接入（stdio 服务 + bundle）与一个备用的 dsh-go 原生插件实现；不包含自动登录、无头浏览器或公网部署。
