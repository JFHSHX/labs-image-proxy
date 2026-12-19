# MAI Voice 2.1 使用指南

适用：本地 `labs-image-proxy` 网关 + `labs_voice_generate` 工具（DSH MCP 或 dsh-go 原生插件）。
当前状态：真实语音生成/保存已实测；离线测试通过（`node --test test/*.test.js`）。

## 1. 快速开始

1. 启动本地代理：

```bash
cd /root/workspace/labs-image-proxy
./start.sh
```

2. 健康检查：

```bash
curl -s http://127.0.0.1:8789/healthz
```

3. 让 Agent 生成语音，示例：

> 用 `labs_voice_generate` 朗读：你好，这是 MAI Voice 2.1 测试。音色 `zh-CN-Mei`，语气 `neutral`，文件名 `labs-voice-guide-test`。

4. 成功后文件默认保存到：

`/sdcard/Download/DSH-Go/`

返回 Markdown 形如：

`[Labs voice](</sdcard/Download/DSH-Go/labs-voice-guide-test.wav>)`

音频是文件，不是图片：不要调用 `present_image`。

## 2. 工具参数

`labs_voice_generate` 参数：

| 参数 | 必填 | 说明 |
|---|---:|---|
| `text` | 是 | 要朗读的文本，工具上限 8000 字符 |
| `voice` | 否 | 音色；默认取环境变量或配置，常见默认 `en-US-Harper` |
| `style` | 否 | 语气/风格；默认 `neutral` |
| `model` | 否 | 默认 `labs-mai-voice-2.1` |
| `filename` | 否 | 只写主文件名，扩展名自动按音频类型生成 |

返回字段：`savedTo`、`paths`、`markdown`、`count`、`model`、`voice`、`style`、`format`、`prompt`。

## 3. 音色与语气

MAI Voice 2.1 的音色和语气会拼成文本前缀发送给 Labs：

`[voice_style] 你要朗读的文本`

例如：

`[zh-CN-Mei_whispering] 今晚小声一点`

常见中文音色：

- `zh-CN-Bo`
- `zh-CN-Grant`
- `zh-CN-Harper`
- `zh-CN-Lan`
- `zh-CN-Mei`
- `zh-CN-Wei`

常见英文音色：

- `en-US-Ethan`
- `en-US-Grant`
- `en-US-Harper`
- `en-US-Iris`
- `en-US-Jasper`
- `en-US-Olivia`
- `en-US-Sage`

常见语气/风格：

`neutral`、`joyful`、`sad`、`excited`、`angry`、`whispering` 等。
不同音色支持的语气集合可能不同，完整清单见：
<https://labs.microsoft.ai/model-assets/azure_3p_voice_2_1_settings.json>

## 4. 直接调用网关

工具内部请求的是 `POST /v1/audio/speech`。你也可以直接调用：

```bash
node -e 'fetch("http://127.0.0.1:8789/v1/audio/speech",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({model:"labs-mai-voice-2.1",input:"你好，这是 MAI Voice 2.1 测试",voice:"zh-CN-Mei",style:"neutral",response_format:"b64_json"})}).then(r=>r.json()).then(r=>console.log(r.data[0].format,r.data[0].b64_json.length))'
```

注意：命令行输出的是 base64 数据长度；要直接落盘，优先使用 `labs_voice_generate`。

## 5. 故障排查

| 现象 | 处理 |
|---|---|
| `401 authentication_required` | 更新 `/root/workspace/labs-image-proxy/.env` 里的 `LABS_COOKIE`，然后重启服务 |
| `403 labs_access_forbidden` | 在浏览器完成登录、法律/年龄或图片同意后重试 |
| `451 labs_biometric_notice_required` | 先在浏览器完成 biometric/consent notice |
| `429 rate_limited` | 等待并遵守 `Retry-After`，不要高频重试 |
| artifact 下载失败 | 本代理已先创建 `/api/share` 分享链接再下载；若仍失败，查看上游 Share 阶段错误 |

## 6. 安全与隐私

- Cookie 只保存在本地 `.env`，不会写入聊天、日志或 GitHub。
- Labs 私有 artifact 地址对 API 请求返回 403；代理会先创建分享链接再下载。
- 本服务默认只监听 `127.0.0.1:8789`，不要暴露到公网。
