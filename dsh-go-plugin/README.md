# local-labs-image-proxy

dsh-go 原生小插件：在手机 App 里调用本机的 [labs-image-proxy](../README.md)。

- 输入框上方胶囊：**出图**（读取当前输入框草稿，生成后复制图片 Markdown，不自动发送）。
- 输入框上方状态条：**出图面板**（点一下打开面板）。
- 面板：显示本地代理状态、模型、最近一次提示词和生成的图片。
- Agent 工具：`labs_image_generate`（参数 `prompt`、可选 `model` / `size` / `n` / `filename` / `image` / `images`；如果用户消息里带了参考图，必须通过 `image` 或 `images` 原样带上，最多 4 张；成功返回 `savedTo`、`paths`、`referenceCount`、`referenceImages` 和图片 Markdown）。

默认走本机代理 `http://127.0.0.1:8789`。点「出图」时如果服务没启动，插件会自动执行 `../start.sh` 拉起服务；20 秒内没起来会提示启动失败。

安装：

```bash
dsh plugin --profile web add /root/workspace/labs-image-proxy/dsh-go-plugin
```

检查：

```bash
node /root/.dsh/skills/dsh-go-plugin/kit/bin/check.mjs /root/workspace/labs-image-proxy/dsh-go-plugin --load
```

Agent 工具调用示例：让 Agent “用 labs_image_generate 生成一只站在枝头上的彩色小鸟，16:9，n=1”。用户消息附带参考图时，必须让 Agent 读取消息中的参考图并用 `image` 传入单张，或用 `images` 数组传入多张（最多 4 张），不要只发文字提示词。工具默认把 PNG 保存到 `/sdcard/Download/DSH-Go/`，成功后的 `paths` 需要传给 `present_image`。

改动 `lib/index.js` 或新增 `lib/tool.js` 后，需要在 App 的「引擎」页重启引擎；改动 `package.json` 会自动重读。
