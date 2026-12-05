# local-labs-image-proxy

dsh-go 原生小插件：在手机 App 里调用本机的 [labs-image-proxy](../README.md)。

- 输入框上方胶囊：**出图**（读取当前输入框草稿，生成后复制图片 Markdown，不自动发送）。
- 输入框上方状态条：**出图面板**（点一下打开面板）。
- 面板：显示本地代理状态、模型、最近一次提示词和生成的图片。

默认走本机代理 `http://127.0.0.1:8789`，需要先用 `../start.sh` 启动服务。

安装：

```bash
dsh plugin --profile web add /root/workspace/labs-image-proxy/dsh-go-plugin
```

检查：

```bash
node /root/.dsh/skills/dsh-go-plugin/kit/bin/check.mjs /root/workspace/labs-image-proxy/dsh-go-plugin --load
```

改动 `lib/index.js` 后，需要在 App 的「引擎」页重启引擎；改动 `package.json` 会自动重读。
