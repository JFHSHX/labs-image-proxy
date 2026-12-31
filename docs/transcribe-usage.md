# MAI Transcribe 2.5 使用指南（语音转文字）

适用：本地 `labs-image-proxy` 网关 + `labs_transcribe` 工具（DSH MCP 接入）。
接口：`POST /v1/audio/transcriptions`，模型 `labs-mai-transcribe-2.5`，用法与 OpenAI Whisper API 兼容。

## 1. 功能简介

把一段 MP3 或 WAV 录音交给网关，换回文字。支持：

- **逐字 / 清理两种模式**：`verbatim` 逐字转写（保留语气词），`clean` 清理语气词；省略时用上游默认。
- **说话人分离**：`diarize: true` 区分不同说话人。
- **热词**：`hotwords` 提高人名、术语的识别率。
- **多种返回格式**：JSON、详细 JSON（另含 segments、富转写、引用）、纯文本。

硬性限制：只支持 MP3 和 WAV，文件不超过 10 MiB。

## 2. 快速开始

1. 启动本地网关：

```bash
cd 进入项目根目录
./start.sh
```

2. 健康检查：

```bash
curl -s http://127.0.0.1:8789/healthz
```

3. 然后让 Agent 调用 `labs_transcribe`（见第 6 节），或直接调用接口（第 3–5 节）。

## 3. 请求方式一：multipart/form-data

与 OpenAI Whisper API 的用法完全兼容：`file` 字段上传音频，可选字段 `model`、`diarize`、`hotwords`、`transcript_mode`、`response_format`。

```bash
curl -s -X POST http://127.0.0.1:8789/v1/audio/transcriptions \
  -F "file=@/path/to/你的录音.mp3" \
  -F "model=labs-mai-transcribe-2.5" \
  -F "transcript_mode=clean" \
  -F "diarize=true" \
  -F "hotwords=张三 李四 Azure" \
  -F "response_format=json"
```

## 4. 请求方式二：JSON

`file` 字段接受 data URL（`data:audio/wav;base64,...`）或纯 base64 字符串，可选携带 `file_name`：

```bash
node -e 'const fs=require("fs");const b=fs.readFileSync("/path/to/你的录音.wav").toString("base64");fetch("http://127.0.0.1:8789/v1/audio/transcriptions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({file:"data:audio/wav;base64,"+b,file_name:"meeting.wav",transcript_mode:"verbatim",response_format:"json"})}).then(r=>r.json()).then(console.log)'
```

curl 版：

```bash
curl -s -X POST http://127.0.0.1:8789/v1/audio/transcriptions -H "content-type: application/json" -d '{"file":"data:audio/wav;base64,<base64内容>","file_name":"meeting.wav"}'
```

## 5. 参数表

| 参数 | 必填 | 说明 |
|---|---:|---|
| `file` | 是 | 音频内容。multipart 用 `file` 字段上传；JSON 用 data URL 或纯 base64 |
| `file_name` | 否 | 文件名（仅 JSON 方式） |
| `model` | 否 | 默认 `labs-mai-transcribe-2.5` |
| `diarize` | 否 | `true` 开启说话人分离 |
| `hotwords` | 否 | 空格分隔的热词，≤1000 字符，提高人名/术语识别 |
| `transcript_mode` | 否 | `verbatim` 逐字（保留语气词）/ `clean` 清理语气词；省略用上游默认 |
| `response_format` | 否 | `json`（默认，返回 `{text, model}`）/ `verbose_json`（另含 `segments`、`rich_transcription`、`citations`）/ `text`（纯文本响应体） |

默认 `json` 的返回形如：

```json
{"text":"转写出来的文本内容","model":"labs-mai-transcribe-2.5"}
```

## 6. MCP 工具：labs_transcribe

在 DSH 中，该工具以 `mcp__labs__labs_transcribe` 出现（平时按短名 `labs_transcribe` 称呼）：

| 参数 | 必填 | 说明 |
|---|---:|---|
| `file` | 是 | 本地 MP3/WAV 文件路径 |
| `model` | 否 | 默认 `labs-mai-transcribe-2.5` |
| `diarize` | 否 | 说话人分离开关 |
| `hotwords` | 否 | 空格分隔的热词 |
| `transcript_mode` | 否 | `verbatim` / `clean` |

返回：转写文本。

使用示例（直接对 Agent 说）：

> 用 labs_transcribe 转写 meeting.mp3，开启说话人分离，transcript_mode 用 clean。

## 7. 限制

- **格式**：只支持 MP3 和 WAV（对应 MIME 类型 `audio/mpeg`、`audio/mp3`、`audio/wav`、`audio/x-wav`）。
- **大小**：≤ 10 MiB（10485760 字节），超过返回 `400 audio_too_large`。
- 其他格式返回 `400 invalid_audio_type`；缺 `file` 返回 `400`。

## 8. 错误码表

| 状态码 | 含义 | 怎么办 |
|---|---|---|
| `400` | 音频过大 / 格式不支持 / 缺文件 | 检查格式为 MP3 或 WAV 且 ≤10 MiB；确认传了 `file` 字段 |
| `401` | Cookie 缺失或失效 | 重新导出 Cookie 写入 `Cookie.txt`（网关自动读取），或运行 `node scripts/refresh-cookie.js <文件>` |
| `429` | 上游限流 | 遵守响应里的 `Retry-After`，不要高频重试 |
| `451` | 生物识别声明未确认 | 先在浏览器完成相应确认，网关不会代你接受 |
| `502` | 上游错误 | 稍后重试 |

## 9. 接入 OpenAI 兼容客户端（语音输入）

本接口就是 OpenAI 语音转写接口的本地替身。任何支持「自定义 OpenAI Base URL」的语音输入 / 听写 / 转写应用，都可以直接把本网关当 Whisper 用，无需改代码：

| 配置项 | 填什么 |
|---|---|
| Base URL | `http://127.0.0.1:8789/v1`（仅本机；其他设备需同网段并把 `.env` 的 `ADDR` 改为 `0.0.0.0`，注意安全） |
| 转写端点 | `POST /v1/audio/transcriptions`（multipart，`file` 字段） |
| 模型名 | `labs-mai-transcribe-2.5`；也接受 OpenAI 官方名 `whisper-1`、`gpt-4o-transcribe`、`gpt-4o-mini-transcribe`（自动映射，写死模型名的 App 无需改） |
| API Key | 随意；`.env` 里 `PROXY_API_KEY` 留空时不鉴权，填了则要一致 |

- OpenAI SDK 会多发的 `language`、`temperature` 等字段会被安全忽略；`response_format` 支持 `json`（默认）/`verbose_json`/`text`，暂不支持 `srt`/`vtt` 字幕格式。
- 首次使用需同意一次语音生物识别声明（见第 2 节快速开始之后的说明，或运行 `node scripts/accept-audio-consent.js`）。

## 10. 与 OpenAI Whisper API 的差异

兼容的部分：multipart 的 `file` 字段上传、JSON 请求体、`model` 与 `response_format` 等参数名，整体用法与 Whisper API 一致，现成的 Whisper 风格客户端代码基本可以直接对接。

差异（以本网关实现为准）：

1. 模型名是 `labs-mai-transcribe-2.5`，不是 whisper-* 系列模型。
2. 只支持 MP3 / WAV，大小上限 10 MiB。
3. 额外参数：`diarize`（说话人分离）、`hotwords`（热词）、`transcript_mode`（逐字/清理），Whisper API 没有这些参数。
4. `verbose_json` 返回中另含 `rich_transcription`、`citations` 字段。
5. 鉴权走本地网关 + Labs Cookie，而不是 OpenAI API Key；`429` 限流来自上游 Labs。
