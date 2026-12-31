# labs-image-proxy 零基础教程

> 「婴儿也能看懂」的完整使用教程。
> 面向零基础读者：没用过命令行、没用过 API 也能跟着做。每一步照着命令复制执行即可。
> 项目地址：<https://github.com/JFHSHX/labs-image-proxy>

开始前，先用一句话解释三个名词。已经懂了可以直接跳到「这是什么」。

- **网关（Gateway）**：一个跑在你自己设备上的「翻译 + 前台接待」。你用标准格式（OpenAI API 格式）对它说话，它把你的话翻译后转交给 Labs 网站，再把结果带回来给你。
- **Cookie**：网站在你登录时存在浏览器里的「入场券」。labs.microsoft.ai 只允许登录用户生成内容，所以网关需要拿着你的 Cookie 才能替你办事。Cookie 相当于钥匙，必须保密。
- **MCP**：AI 助手的一种插件标准。网关可以作为一个 MCP 插件「插」进 DSH 这类 AI 应用，插好之后你在对话里就能直接让它生图、配音、转写。

## 快速导航

| 章节 | 内容 |
|---|---|
| 1–2 | 这是什么、能做什么 |
| 3 | 准备工作：设备与账号 |
| 4–7 | 下载仓库 → 装依赖 → 配置 Cookie → 启动网关 |
| 8 | 逐个试用生图、语音合成、语音转文字 |
| 9 | 接入 DSH（MCP） |
| 10 | 常见问题 |
| 11–12 | 接口速查表、下一步 |

## 1. 这是什么

`labs-image-proxy` 是一个纯 Node.js 写的**本地网关**：它把 MAI Labs（labs.microsoft.ai）网页版适配成 OpenAI 兼容的 API。任何会调用 OpenAI API 的程序，都可以直接改用它。

大白话讲，它有三个特点：

- 网关本身**零运行时依赖**：不需要 `npm install`，下载下来就能启动。
- 默认只监听本机 `127.0.0.1:8789`，不暴露到互联网，比较安全。
- 上游是 labs.microsoft.ai 官方网页版，所以需要**你自己的 Labs 登录状态（Cookie）**。

## 2. 它能做什么

三个能力，先各用一句话说清楚：

| 能力 | 一句话 | 例子 |
|---|---|---|
| 生图 | 写一句话，得到一张图 | 「生成一只在窗台上打瞌睡的小橘猫」 |
| 语音合成 | 写一句话，得到一段语音 | 「用温柔的声音把这句话读出来」 |
| 语音转文字 | 交一段录音，得到一段文字 | 「把这段会议录音转成文字」 |

具体一点：

1. **生图**：模型 `labs-mai-image-2.7`（默认）和 `labs-mai-image-2.7-flash`。
   - 文生图：`POST /v1/images/generations`；
   - 带参考图生图：`POST /v1/images/edits`，最多 4 张参考图。
2. **语音合成**：模型 `labs-mai-voice-2.1`，接口 `POST /v1/audio/speech`。
   - 一次最多 32000 字符；音色如 `en-US-Harper`、`zh-CN-Mei`。
3. **语音转文字**：模型 `labs-mai-transcribe-2.5`，接口 `POST /v1/audio/transcriptions`。
   - 上传 MP3 或 WAV（≤10 MiB），支持说话人分离、热词、逐字/清理模式。
   - 专门文档见 [transcribe-usage.md](transcribe-usage.md)。

另有两个不用登录 Cookie 也能查的接口：`GET /healthz`（健康检查）、`GET /v1/models`（模型列表）。

上游配额（每天）：`labs-mai-image-2.7` 每用户 20 张、每 IP 60 张；`labs-mai-image-2.7-flash` 每用户 40 张、每 IP 120 张。用完要等第二天。

## 3. 准备工作

- **设备**：Android 手机 + dsh-go（Ubuntu proot 环境），或任何装了 Node.js 20+ 的电脑（Linux / macOS / Windows 都行）。
- **检查 Node.js**：在终端运行 `node -v`，显示 v20 或更高即可（22 及以上更稳妥）。
- **Labs 账号**：能在浏览器里正常登录 <https://labs.microsoft.ai>。

开始前自查一下：

- [ ] 终端里运行 `node -v`，版本在 20 及以上。
- [ ] 浏览器能正常登录 labs.microsoft.ai。
- [ ] 知道网关想停下来时，在它的终端窗口按 `Ctrl + C`。

## 4. 第 1 步：下载仓库

```bash
git clone https://github.com/JFHSHX/labs-image-proxy.git
cd labs-image-proxy
```

（没有 git 的话，在 GitHub 页面下载 ZIP 压缩包，解压后进入解压出来的目录。）

✅ **怎么算成功**：运行 `ls`，能看到 `README.md`、`start.sh`、`src`、`package.json` 这些文件。

## 5. 第 2 步：安装依赖（或者不装）

**网关本身不需要安装任何依赖**（零运行时依赖）。只想试用功能的话，直接跳到第 3 步。

只有第 6 步要接入 DSH（MCP 接入）时，才需要装一个依赖——MCP 服务器需要 `@modelcontextprotocol/server`：

```bash
npm i @modelcontextprotocol/server
```

✅ **怎么算成功**：安装完成后，项目里存在 `node_modules/@modelcontextprotocol/server` 目录。

## 6. 第 3 步：配置 Cookie（最重要的一步）

网关要替你去调用 Labs，所以需要你的入场券（Cookie）。

### 6.1 从浏览器里拿到 Cookie

1. 用浏览器打开 <https://labs.microsoft.ai> 并登录，完成可能出现的年龄、条款等确认。
2. 按 `F12` 打开开发者工具，切换到 **Network（网络）** 面板。
3. 刷新页面（F5），在列表里点任意一个域名为 `labs.microsoft.ai` 的请求。
4. 在 **Request Headers（请求标头）** 里找到 `Cookie`，**复制整条值**。

### 6.2 把 Cookie 交给网关

网关从一个「Cookie 源文件」自动读取：默认是项目根目录的 `Cookie.txt`（也可以在 `.env` 里用 `LABS_COOKIE_SOURCES` 指定其他路径，支持分号/逗号分隔多个）。两种方式，任选其一。

**方式 A（推荐，自动保活）**：用任意文本编辑器把复制的 Cookie 完整粘贴进项目根目录的 `Cookie.txt` 并保存（不要带引号、不要有多余换行）。网关启动后会自动读取这个文件并做保活探测，之后 Cookie 更新也不需要重启。

**方式 B（手动推送）**：Cookie 已经放在某个文件里时，运行：

```bash
node scripts/refresh-cookie.js <你的Cookie文件>
```

也可以直接在项目的 `.env` 文件里写 `LABS_COOKIE=<你的Cookie>`（没有 `.env` 时，可复制 `.env.example` 改名为 `.env` 再填）。

### 6.3 保密红线

- Cookie 相当于你的 Labs 账号凭据：**绝不提交 Git、绝不发到聊天里、绝不给别人看**。
- 本教程所有示例都用 `<你的Cookie>` 占位；实际使用时替换成真实内容，但别泄露。

✅ **怎么算成功**：`Cookie.txt` 已存在，里面是一整行长字符串（Cookie 请求头的完整内容）。这个文件不要截图、不要发给任何人。

### 6.4 Cookie 自动续期（进阶，一次配置）

Cookie 大约 8 小时过期一次。配置自动续期后，网关会在过期时自动用**无头静默 SSO** 刷新，从此不用再手动导出 Cookie。

**原理**：先用 VNC 做一次有头登录（密码/验证码由你亲手输入），把长效的微软账号会话（MSA cookie，可用数月）存进本机浏览器 profile `~/.labs-vnc-profile`。之后网关每 20 分钟探测，发现 Cookie 过期就自动运行 `scripts/labs-session-refresh.js`：用该 profile 在无头浏览器里完成静默 SSO，拿到新 `AppServiceAuthSession`、用 `/.auth/me` 验证后写回 Cookie 源文件，网关随即自动接管。

**依赖**：

```bash
npm i                             # 会装上 playwright（devDependency，网关本体仍零依赖）
npx playwright install chromium   # 或在 .env 里用 LABS_CHROMIUM_PATH 指定已有浏览器
```

**一次性配置**（需要虚拟显示 + 一个 VNC 客户端，如手机上的 AVNC）：

```bash
# 1. 安装工具（Ubuntu/Debian）
sudo apt-get install -y xvfb x11vnc openbox

# 2. 启动虚拟显示、窗口管理器、VNC 服务（先按提示设置 VNC 密码，最多 8 位）
Xvfb :99 -screen 0 1280x800x24 &
DISPLAY=:99 openbox &
x11vnc -storepasswd ~/.vncpass
DISPLAY=:99 x11vnc -display :99 -localhost -forever -shared -noshm -rfbauth ~/.vncpass &

# 3. 启动有头浏览器并停在登录页（最长等 6 分钟）
node scripts/vnc-login.js
```

4. 用 VNC 客户端连接 `127.0.0.1:5900`（输入上一步的 VNC 密码），会看到 Chromium 窗口停在微软登录页。
5. 在窗口里**亲手**登录：邮箱/密码、可能的验证码，遇到「Stay signed in?」选保留。
6. 登录跳回后脚本自动抓取新 Cookie 写入 Cookie 源文件，网关 15 秒内接管。随后可以关掉 VNC 并停掉 `x11vnc`/`Xvfb`。

**之后全自动**：约 8 小时一次的 Cookie 续期不再需要任何操作。想关闭：`.env` 里设 `LABS_AUTO_REFRESH=0` 后重启网关。

**唯一需要再人管的**：MSA 长效会话到期（罕见，数月量级）——重跑一次 `node scripts/vnc-login.js` 再 VNC 登录一遍即可。

**安全说明**：

- 全程**不截图、不记录密码**，只保存会话 Cookie。
- `~/.labs-vnc-profile` 内含账号会话凭据：目录权限 `700`，**绝不提交 Git**。
- VNC 服务只绑定 `-localhost`（不暴露局域网），登录完成后建议停掉。

## 7. 第 4 步：启动网关

```bash
./start.sh
```

如果提示 Permission denied（没有执行权限），改用：

```bash
bash start.sh
```

网关在前台运行（相当于执行 `node src/index.js`），**不要关掉这个终端窗口**。屏幕上没有报错，就是正常状态。

> 想停止网关：在那个终端窗口按 `Ctrl + C`；想再启动，重新运行 `./start.sh` 即可。

**另开一个终端**，验证它活着：

```bash
curl -s http://127.0.0.1:8789/healthz
```

本机没有 curl？用 node 一行命令，效果一样：

```bash
node -e "fetch('http://127.0.0.1:8789/healthz').then(r=>r.json()).then(console.log)"
```

✅ **怎么算成功**：输出里看到 `"status":"ok"`，说明网关已经启动成功。输出里还会显示 Cookie 配置状态（这个接口不验证 Cookie 是否有效）。

顺手看一下模型列表：

```bash
curl -s http://127.0.0.1:8789/v1/models
```

✅ **怎么算成功**：能看到 4 个模型：`labs-mai-image-2.7`、`labs-mai-image-2.7-flash`、`labs-mai-voice-2.1`、`labs-mai-transcribe-2.5`。

> 提示：之后如果用 DSH 的 MCP 工具（第 6 步），首次调用工具时会自动执行 `./start.sh` 拉起网关，不需要你手动启动。

## 8. 第 5 步：逐个功能试用

下面的例子都假设网关已经启动。如果你在 `.env` 里设置了 `PROXY_API_KEY=<密钥>`，请求还需要加头 `Authorization: Bearer <密钥>`；留空（默认）则不用鉴权。

### 8.1 生图

curl 版：

```bash
curl -s -X POST http://127.0.0.1:8789/v1/images/generations -H "content-type: application/json" -d '{"prompt":"一只打瞌睡的小橘猫，窗台上晒着太阳","n":1,"size":"1:1","response_format":"url"}'
```

node 版：

```bash
node -e 'fetch("http://127.0.0.1:8789/v1/images/generations",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({prompt:"一只打瞌睡的小橘猫，窗台上晒着太阳",n:1,size:"1:1",response_format:"url"})}).then(r=>r.json()).then(console.log)'
```

参数速览：

- `prompt`：必填，描述你想画的图。
- `n`：1–4，生成几张。
- `size`：支持 `16:9`、`4:3`、`1:1`、`3:4`、`9:16`，或 OpenAI 像素尺寸（如 `1024x1024`）。
- `response_format`：`url`（返回图片地址）或 `b64_json`（返回 Base64 数据）。
- 参考图生图用 `POST /v1/images/edits`：`image` 字段接受 data URL 或 base64，最多 4 张参考图（参考图限 JPEG、PNG、WebP）。

想用参考图试试图生图（multipart 上传）：

```bash
curl -s -X POST http://127.0.0.1:8789/v1/images/edits -F "image=@/path/to/reference.png" -F "prompt=把背景换成星空" -F "size=16:9" -F "response_format=url"
```

✅ **怎么算成功**：返回 JSON，其中 `data` 数组里的 `url` 是图片地址（Labs 分享链接，知道链接即可访问）。用浏览器打开它，就能看到生成的图。

### 8.2 语音合成

推荐 node 版（自动把音频解码并保存到文件）：

```bash
node -e 'fetch("http://127.0.0.1:8789/v1/audio/speech",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({model:"labs-mai-voice-2.1",input:"你好，这是 MAI Voice 2.1 测试",voice:"zh-CN-Mei",style:"neutral",response_format:"b64_json"})}).then(r=>r.json()).then(r=>{const fs=require("fs");const fmt=r.data[0].format||"wav";fs.writeFileSync("/tmp/labs-voice-test."+fmt,Buffer.from(r.data[0].b64_json,"base64"));console.log("已保存 /tmp/labs-voice-test."+fmt)})'
```

curl 版（直接返回音频地址）：

```bash
curl -s -X POST http://127.0.0.1:8789/v1/audio/speech -H "content-type: application/json" -d '{"model":"labs-mai-voice-2.1","input":"你好，这是测试","voice":"zh-CN-Mei","style":"neutral","response_format":"url"}'
```

参数速览：

- `input` 或 `text`：要朗读的文本，最多 32000 字符。
- `voice`：音色，如 `en-US-Harper`、`zh-CN-Mei`。
- `style`：风格/语气，如 `neutral`。
- `response_format`：`mp3`、`url` 或 `b64_json`。

✅ **怎么算成功**：node 版打印 `已保存 /tmp/labs-voice-test.wav`（或 mp3），播放一下能听到朗读声；curl 版返回的 JSON 里带有音频地址。

### 8.3 语音转文字

先准备一个测试音频。如果你手边有现成的 MP3/WAV 录音，跳过这段；没有的话，用下面的命令生成一个 1 秒的静音 WAV：

```bash
node -e 'const fs=require("fs");const sr=16000;const data=Buffer.alloc(sr*2);const h=Buffer.alloc(44);h.write("RIFF",0);h.writeUInt32LE(36+data.length,4);h.write("WAVE",8);h.write("fmt ",12);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(sr,24);h.writeUInt32LE(sr*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write("data",36);h.writeUInt32LE(data.length,40);fs.writeFileSync("/tmp/test.wav",Buffer.concat([h,data]));console.log("已生成 /tmp/test.wav")'
```

curl 版（multipart 上传，用法与 OpenAI Whisper API 兼容）：

```bash
curl -s -X POST http://127.0.0.1:8789/v1/audio/transcriptions -F "file=@/tmp/test.wav" -F "transcript_mode=clean"
```

node 版（JSON + Base64）：

```bash
node -e 'const fs=require("fs");const b=fs.readFileSync("/tmp/test.wav").toString("base64");fetch("http://127.0.0.1:8789/v1/audio/transcriptions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({file:"data:audio/wav;base64,"+b,transcript_mode:"clean"})}).then(r=>r.json()).then(console.log)'
```

✅ **怎么算成功**：返回 `"text"` 和 `"model":"labs-mai-transcribe-2.5"` 组成的 JSON。静音文件的 `text` 可能是空字符串，这属于正常现象——只要返回结构正确，就说明链路通了。想测真实识别效果，请准备一段有人说话的 mp3/wav。完整参数文档见 [transcribe-usage.md](transcribe-usage.md)。

## 9. 第 6 步：接入 DSH（可选）

如果你用 DSH（比如手机上的 dsh-go App），可以把网关作为 MCP 插件接进去，之后在对话里直接使唤它。

1. 项目自带 `dsh-mcp-bundle/`（bundle 名 `@local/labs-mcp`），它通过 `cordis.patch.yml` 向 DSH 注入 stdio MCP 服务器 `mcp/server.mjs`。
2. 前提：第 2 步已安装 `@modelcontextprotocol/server`。
3. 把这个 bundle 安装进你的 DSH（具体安装入口依你的 DSH 版本而定），安装后即生效。
4. 首次调用工具时会自动拉起网关（`./start.sh`），不用手动启动。

接入成功后，Agent 的工具列表里会出现 5 个工具（完整名字带 `mcp__labs__` 前缀）：

| 工具 | 用途 |
|---|---|
| `labs_image_generate` | 生图（文生图 / 最多 4 张参考图生图），PNG 保存到配置的输出目录（环境变量 `LABS_OUTPUT_DIR`） |
| `labs_voice_generate` | 文本转语音，音频保存到同一目录 |
| `labs_transcribe` | 语音转文字（传本地 mp3/wav 路径），返回转写文本 |
| `labs_find_inspiration` | 检索本地生图灵感库 |
| `labs_status` | 查看网关健康、Cookie 状态与默认参数 |

✅ **怎么算成功**：让 Agent 调用 `labs_status`，它能返回网关状态和 Cookie 配置状态，即接入完成。然后试一句「用 labs_image_generate 生成一张……」。

## 10. 常见问题

| 现象 | 原因 | 怎么办 |
|---|---|---|
| `401`（authentication_required） | Cookie 缺失或过期 | 按第 3 步重新导出 Cookie，写入 `Cookie.txt`（网关会自动读取），或运行 `node scripts/refresh-cookie.js <文件>` |
| `429`（rate_limited） | 上游限流，或当天配额用完 | 遵守响应里的 `Retry-After`；生图配额为每用户 20 张 / 每 IP 60 张每天（2.7），40 / 120（flash），用完明天再来 |
| `451` | 生物识别声明未确认 | 先在浏览器里完成相应确认，网关不会代你接受 |
| `502` | 上游错误 | 稍后重试 |
| 启动时提示端口被占用 | `8789` 端口被其他程序占用 | 改 `.env` 里的 `PORT` 为其他端口，然后重启 |
| `curl: command not found` | 本机没有 curl | 用教程里的 node 一行命令（每步都给了两种写法） |
| 想给 API 加鉴权 | — | 在 `.env` 设置 `PROXY_API_KEY=<密钥>`，请求需带 `Authorization: Bearer <密钥>`；留空 = 不鉴权 |

再提醒两个常见误区：

- **Cookie 是机密**：不进 Git、不发聊天、不截图外传。
- **不要暴露公网**：网关默认只监听本机 `127.0.0.1`，不要改成全网监听暴露到公网。

## 11. 接口速查表

| 方法 | 路径 | 用途 | 说明 |
|---|---|---|---|
| GET | `/healthz` | 健康检查 | 免鉴权；报告服务状态与是否已配置 Cookie，不验证 Cookie 有效性 |
| GET | `/v1/models` | 模型列表 | 免鉴权 |
| POST | `/v1/images/generations` | 文生图 | `prompt` 必填；`n`=1–4；`size`=比例或像素；`response_format`=`url`\|`b64_json` |
| POST | `/v1/images/edits` | 图生图 | 最多 4 张参考图；`image` 接受 data URL 或 base64 |
| POST | `/v1/audio/speech` | 语音合成 | `input`/`text` ≤32000 字符；`voice`、`style`；`response_format`=`mp3`\|`url`\|`b64_json` |
| POST | `/v1/audio/transcriptions` | 语音转文字 | MP3/WAV ≤10 MiB；详见 [transcribe-usage.md](transcribe-usage.md) |

模型一览：

| 模型 | 用途 |
|---|---|
| `labs-mai-image-2.7` | 生图（默认） |
| `labs-mai-image-2.7-flash` | 生图（更快、配额更多） |
| `labs-mai-voice-2.1` | 语音合成 |
| `labs-mai-transcribe-2.5` | 语音转文字 |

> 注意：Labs 是实验性预览服务，网页协议可能随时改变；登录 Cookie 实测约 7–8 小时有效，网关内置保活探测，日常遇到 401 时重新导出 Cookie 即可。

## 12. 下一步

- 语音转文字的完整参数文档：[transcribe-usage.md](transcribe-usage.md)。
- 语音合成的完整使用指南：[voice-usage.md](voice-usage.md)。
- 想知道网关背后是怎么和 Labs 网页打交道的：[upstream-protocol.md](upstream-protocol.md)。
- 遇到教程没覆盖的问题：先看网关终端的报错输出，再重新导出 Cookie 试一次；仍不行就检查是不是配额（429）问题。
