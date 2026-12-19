# MAI Labs 上游协议记录

记录日期：2026-12-05（语音章节补充于 2026-12-12，基于当前前端静态代码与公开 voice settings 文件整理，并已完成真实语音实测）。

## 已直接验证

- `GET /api/config` 可匿名读取，列出 `mai-image-2-7` 与 `mai-image-2-7-flash`，参考图上限为 4。
- 匿名 `/.auth/me` 未通过；图像首页在提交前强制检查它。
- 匿名 `POST /api/trpc/conversations.create?batch=1` 实测 HTTP 401。因此真实生成需要登录 Cookie。
- 2026-12-05 登录后实测：创建会话、首条初始化、`/api/chat/stream`、`/api/share`、`/api/share/<id>` 全部 200，最终分享制品下载 200，得到 1024×1024 PNG。
- 登录后 `POST /api/trpc/conversations.addPromptAndInitResponse` 首条提示可接受 `lastMessageId: null`；缺字段报 Zod `Required`，空字符串会触发 409 冲突。
- 私有 `/api/artifacts/...` 下载返回 403 `{"error":"Forbidden"}`；改用分享链接后可下载。

## 根据当前前端静态代码整理，待登录实测

### 1. 创建会话

```http
POST /api/trpc/conversations.create?batch=1
Content-Type: application/json
Cookie: <用户自行配置>

{"0":{"title":"prompt 的前 80 字符","modelId":"mai-image-2-7-flash"}}
```

客户端兼容直接 tRPC data 与带 `json` 包装的响应，并读取 `id`。

### 2. 初始化提示词与待生成消息

首条提示需要 `lastMessageId: null`。

文生图调用 `conversations.addPromptAndInitResponse`：

```json
{"0":{"conversationId":"<id>","text":"<prompt>","modelId":"mai-image-2-7-flash","lastMessageId":null}}
```

图生图调用 `conversations.addImagePromptAndInitResponse`，额外传入：

```json
{
  "images": [
    {
      "imageBase64":"<无 data URL 前缀的 base64>",
      "imageMimeType":"image/png",
      "imageFileName":"reference.png"
    }
  ]
}
```

读取响应中的 `modelMessage.id`。

### 3. 流式生成

```http
POST /api/chat/stream
Content-Type: application/json
traceparent: 00-<32 hex>-<16 hex>-01

{
  "conversationId":"<id>",
  "modelId":"mai-image-2-7-flash",
  "pendingModelMessageId":"<modelMessage.id>",
  "generateImage":true,
  "isFirstMessage":true,
  "aspectRatio":"1:1",
  "userLocation":{"timezone":"Asia/Shanghai"}
}
```

编辑请求不添加 `generateImage`。客户端发送 `aspectRatio`，已实测 `1:1` 得到 1024×1024；2026-12-05 图生图请求 `16:9` 实测得到 1360×768 PNG。其他比例待继续验证。

提示词原样透传，不追加附加要求；协议当前未提供强制像素参数字段，最终像素仍以上游返回尺寸为准。

响应按 SSE `data:` 行解析，图片事件形态为：

```json
{"images":[{"image_url":{"url":"/api/artifacts/..."}}]}
```

`[DONE]` 表示结束。相对图片地址按 Labs 基础源补全，但该私有地址当前下载为 403。

### 4. 分享制品下载（必需）

```http
POST /api/share
Content-Type: application/json

{"modelMessageId":"<modelMessage.id>","imageIndex":0}
```

返回 `{"id":"<shareId>"}`。然后：

```http
GET /api/share/<shareId>
```

返回数据中的 `messages[].primaryArtifact.url` 形如：

```text
/api/shared-artifacts/<shareId>/1
```

该地址可直接下载图片。分享链接知道即可访问，代理返回前请留意隐私。

## 语音合成（MAI-Voice-2.1，`mai-voice-2-1`）

### 前端静态代码结论

- 语音走**与图像相同的对话流水线**，没有独立的 voice 网关 API：创建会话 → `conversations.addPromptAndInitResponse` → `POST /api/chat/stream`。
- 模型元数据为 `id:'mai-voice-2-1'`、`endpoint:'direct-voice'`、`ui:{voicePromptV2:true, voiceSettingsV21:true}`；V2.1 UI 使用 voice settings 版本 `2.1`。
- 音色与风格**不是独立参数字段**，而是拼成用户文本前缀；MAI Voice 2.1（`voicePromptV2` / `voiceSettingsV21`）发送前是 `e = '[' + voice + '_' + style + '] ' + text`。因此一个直接请求形如 `[zh-CN-Mei_neutral] 你好`；旧 voice-2 非 V2.1 路径才是 `[voice:style]`。
- `/api/chat/stream` 请求体与图像一致（`conversationId`、`modelId`、`pendingModelMessageId`、`isFirstMessage`、`userLocation.timezone`），但不发送 `generateImage` 与 `aspectRatio`；前端还要求一个 `traceparent` 头，未验证是否必需。
- SSE 响应里语音走 `audio` 事件：`audio.type === 'url'` 时保存 `audio.url`，否则保存 `audio.content`。前端若拿到 url 型音频会把可见文本替换为 `Voice response`。图片仍走 `images[].image_url.url`，与语音互不相关。
- `canvasWorkflows.generateVoice` / `regenerateVoice` 只服务画布设计，不是 `mai-voice-2-1` 页面的直接语音接口。

### 本代理发送的形态

```json
{"0":{"title":"文本前 80 字符","modelId":"mai-voice-2-1"}}
```

```json
{"0":{"conversationId":"<id>","text":"[zh-CN-Mei_neutral] 你好，这是测试","modelId":"mai-voice-2-1","lastMessageId":null}}
```

```json
{"conversationId":"<id>","modelId":"mai-voice-2-1","pendingModelMessageId":"<modelMessage.id>","isFirstMessage":true,"userLocation":{"timezone":"Asia/Shanghai"}}
```

### 可用音色与风格（公开文件，非登录接口）

`https://labs.microsoft.ai/model-assets/azure_3p_voice_2_1_settings.json` 返回 200，顶层含 `locales`、`speakers`、`defaultSpeaker`、`defaultEmotion`；`speakers` 数量 95。

- `defaultSpeaker: "en-US-Harper"`，`defaultEmotion: "neutral"`。
- `en-US`：`en-US-Ethan`、`en-US-Grant`、`en-US-Harper`、`en-US-Iris`、`en-US-Jasper`、`en-US-Olivia`、`en-US-Sage`。
- `zh-CN`：`zh-CN-Bo`、`zh-CN-Grant`、`zh-CN-Harper`、`zh-CN-Lan`、`zh-CN-Mei`、`zh-CN-Wei`；每个 speaker 的 `emotions` 列表不同，例如 `zh-CN-Bo` 支持 `angry`、`confused`、`determined`、`disgusted`、`embarrassed`、`excited`、`fearful`、`happy`、`hopeful`、`jealous`、`joyful`、`neutral`、`regretful`、`relieved`、`sad`、`shouting`、`softvoice`、`surprised`、`whispering`。
- 其他 locale 的 speaker 也存在于同一文件；未逐条记录。

### 已实现行为

- `src/labs-client.js` 的 `generateVoice()` 复用上述三条上游调用，再从 SSE 收集 `audio` 事件，支持 URL、`data:` 与裸 base64 三种形态。`data:` 音频直接返回；URL 音频先调用 `shareAudio()` 创建分享链接，返回分享制品地址，最终返回 `{ audio: [{ url }], model, requestId? }`。
- `shareAudio(modelMessageId)` 与图片分享相同：`POST /api/share` 只带 `{ modelMessageId }`，再用 `GET /api/share/<shareId>` 读取 `primaryArtifact`。语音页面会返回 `layout:"voice"` 和 `audio/wav` 的 `/api/shared-artifacts/<shareId>/1`。
- `downloadAudio()` 支持 `data:` 音频、外部 HTTPS 音频下载，限制 50 MiB，并按 `sniffAudio()` 校验 RIFF/WAVE、`fLaC`、`OggS`、EBML、`ftyp`、ID3/MPEG、ADTS。私有 `/api/artifacts/...` 对 API 请求返回 403，因此下载前必须先分享。
- 网关 `/v1/audio/speech` 默认 `response_format: 'mp3'`，`url` 返回分享后的音频地址，`b64_json` 行为与 `mp3` 相同。2026-12-12 实测真实语音：创建 conversation → chat/stream SSE audio → `POST /api/share` → `GET /api/share/<id>` → 下载 `/api/shared-artifacts/...`，成功保存 WAV。

## 语音转文字（MAI-Transcribe-2.5，`mai-transcribe-2-5`）

### 前端静态代码结论（2026-12-19 分析 `?model=mai-transcribe-2-5` 页面 chunk）

- `/api/config` 的 `defaultModel` 已切换为 `mai-transcribe-2-5`；模型条目 `{id:"mai-transcribe-2-5", endpoint:"direct-transcribe", supportsContext:true, transcriptModeDefault:"verbatim", ui:{transcribeRichResults:true, transcribeExamplesV2:true, transcribeTranscriptMode:"verbatim"}}`。另有 `mai-transcribe-2`（`supportsLiveTranscription`，挂在 2.5 下）走 `/api/transcribe/live-token` WebSocket 实时转写，**本代理未实现**。
- 会话 title 为 `Audio transcription – <en-US 日期>`；UI 侧用户消息文本是 `[Audio: <文件名>]`。
- 音频通过 tRPC `conversations.addAudioPromptAndInitResponse` 提交：`{conversationId, modelId, audioBase64, audioMimeType, audioFileName, lastMessageId}` → 返回 `{userMessage, modelMessage}`，`modelMessage.id` 即 pendingModelMessageId。
- `POST /api/chat/stream` 请求体 `{conversationId, modelId, pendingModelMessageId, isFirstMessage, transcribeOptions?}`：**不带** `generateImage` / `aspectRatio` / `userLocation`（与语音不同，转写连 userLocation 都没有）。
- `transcribeOptions` 仅在用户设置时携带：`{diarize:true}?`、`{hotwords:"<trimmed>"}?`、`{transcriptMode:"verbatim"|"clean"}?`（mode 字段仅当 `ui.transcribeTranscriptMode` 存在时发送）。
- SSE 数据形态比图像/语音多：`{transcription_segments:[...]}`（分段）、`{rich_transcription:{utterances:[...]}}`（富转写）、`{type:"text",delta:"...",finish_reason?}`（增量文本）、OpenAI 风格 `choices[0].delta.content` + `delta.annotations`（引用）；`[DONE]` 结束。**不需要 share/download**，文本直接从流收集。
- 前端限制：MIME 仅 `audio/mpeg`、`audio/mp3`、`audio/wav`、`audio/x-wav`；大小上限 `0xa00000` = 10 MiB（超限提示 audioTooLarge）；麦克风录音重编码为 16-bit PCM WAV（≤16 kHz 单声道则原样直传）；文件选择器 accept `.mp3,.wav`。
- **生物识别声明**：转写页先调 `ensureConsent("audio-upload")`。`GET /api/biometric-consent?kind=audio-upload` 返回 `{needed, jurisdiction, copyVersion}`；`POST /api/biometric-consent {kind}` 记录同意（无 CSRF token）。2026-12-19 实测当前账号：`audio-upload` 与 `audio-record` `needed:true`（jurisdiction EU_PLUS），`image-upload` `needed:false`——这就是图像/语音合成能直接用而转写首用返回 451 的原因。

### 本代理发送的形态

```json
{"0":{"title":"Audio transcription - Dec 19, 2026","modelId":"mai-transcribe-2-5"}}
```

```json
{"0":{"conversationId":"<id>","modelId":"mai-transcribe-2-5","audioBase64":"<base64>","audioMimeType":"audio/wav","audioFileName":"test.wav","lastMessageId":null}}
```

```json
{"conversationId":"<id>","modelId":"mai-transcribe-2-5","pendingModelMessageId":"<modelMessage.id>","isFirstMessage":true,"transcribeOptions":{"transcriptMode":"verbatim"}}
```

### 已实现行为

- `src/labs-client.js` 的 `transcribe({audio, model, diarize, hotwords, transcriptMode})`：校验 ≤10 MiB 且 MIME 属于 `audio/mpeg|audio/mp3|audio/wav|audio/x-wav`（嗅探兜底），走上述三条上游调用，SSE 收集 segments / richTranscription / 增量文本 / 引用，返回 `{text, segments?, richTranscription?, citations?, model, requestId?}`；空结果按 502 `no_transcript_returned` / `incomplete_stream` 区分。
- 网关 `POST /v1/audio/transcriptions`：multipart（`file` 字段）与 JSON（data URL / 裸 base64 + `file_name`）双形态；`response_format` 支持 `json`（默认）、`verbose_json`（附 segments / rich_transcription / citations）、`text`（纯文本）；模型固定 `labs-mai-transcribe-2.5`。
- 同意声明不自动代 accept：提供一次性脚本 `scripts/accept-audio-consent.js`（GET 状态 → 需要时 POST 同意，等价网页点「Continue」），由用户自己运行。
- 2026-12-19 闭环实测：同意 audio-upload 声明后，语音合成生成的 wav 经网关 JSON 接口与 MCP 工具（`mcp/test-transcribe.mjs`）双链路真实转写成功，逐字模式返回与原文一致（"2.1" 按读法转写为 "Two One"）。**注意**：consent POST 必须带 `traceparent` 头（`00-<32hex>-<16hex>-01`）与 origin/referer，否则 403——脚本已内置。

## 同意与错误处理

- 401：更新 Cookie。
- 403：在浏览器完成登录、法律/年龄或图片上传同意，不自动代为接受。
- 451：参考附件需要 biometric/consent notice；先在浏览器完成（音频上传可运行 `node scripts/accept-audio-consent.js` 一次性同意），不自动代为接受。
- 429：遵守 `Retry-After` 与页面额度，不重试轰炸。
- 空 SSE、无图片、页面或响应结构改变：返回明确上游错误，不伪造成成功。
