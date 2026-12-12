# Labs 登录保活 / 换 cookie 流程

MAI Labs 的登录挂在 Azure App Service Easy Auth 上：本地看到的
`AppServiceAuthSession` 是一个 1132 字符左右的不透明 blob（不是 JWT，解不出过期时间）。
已逐条堵死的自动化登录路径（均为真实实测）：

| 尝试 | 结果 |
| --- | --- |
| `POST login.microsoftonline.com/.../devicecode` | `AADSTS70002`：客户端不是 mobile |
| `POST /.auth/login/aad`（真实 `id_token`，form 与 json 都试过） | `400` |
| `GET` / `POST` `/.auth/refresh` | `403`，无法续期 |
| `GET /.auth/me` | `200` + `id_token`（claims，不是新 session） |

**只有真实浏览器能签出新 session**，实测有效期约 7–8 小时，且浏览器关闭后登录态不会保留。

所以本项目采用「能自动的部分全部自动」的维护层：cookie 只在
`/v1/audio/speech`、`/v1/images/generations` 这类生成请求里被消费，
换 cookie 不需要重启服务，也不需要人工编辑 `.env`。

## 四条自动机制

1. **探测（probe）**：每 20 分钟请求一次 `GET /.auth/me`（实测唯一可靠的存活探针：
   活着返回 200，过期由 Easy Auth 返回 401/403）。`/.auth/refresh` 返回 403、
   `/api/trpc/config.getPublicConfig` 返回 404，都不能用。
2. **保活（keep-alive）**：探测成功的响应头里若带来新的 cookie，
   `LabsClient.captureCookies` 会自动收下并写回 `.env`（Easy Auth 下发的
   `Set-Cookie: AppServiceAuthSession=deleted` 会被忽略，防止把登录洗掉）。
3. **监听导出的 cookie 文件（watch）**：默认每 15 秒看一次
   当前目录下的 `Cookie.txt`（可配置多个源，`;` / `,` / 换行分隔）。
   文件里的 cookie 一变，就自动应用到内存、写回 `.env`，并触发一次探测。
4. **手动推送（refresh）**：

   ```bash
   node scripts/refresh-cookie.js Cookie.txt
   cat Cookie.txt | node scripts/refresh-cookie.js --stdin
   ```

   它会调 `POST /session/refresh`，不重启服务。

## 观察状态

- `GET /healthz` 与 `GET /session` 返回
  `{ state, cookie: {count,names,length}, applies, lastAppliedSource, lastCheckedAt, keepAliveMinutes, sources, envFile }`。
  `state` 为 `alive` / `expired` / `unknown`；只会暴露 cookie 的名字、个数、长度，**不含值**。
- 服务日志每有变化会打一行 `[session] {...}`（`cookie-applied`、`keepalive-failed` 等）。

## 配置（`.env`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `LABS_ENV_FILE` | `.env` | 应用新 cookie 时写回哪个文件 |
| `LABS_COOKIE_SOURCES` | `Cookie.txt` | 监听的导出文件，多个用 `;` 分隔，**整串要加单引号**，否则 `start.sh` 源码 `.env` 时会被分号截断 |
| `LABS_SESSION_POLL_SECONDS` | `15` | 监听间隔 |
| `LABS_KEEPALIVE_MINUTES` | `20` | 探测/保活间隔（只能观察，实测不能真正续期） |

`POST /session/refresh` 的 body：`{ cookie, source?, persist? }`（`persist` 默认 `true`）。

## 登录真死了怎么办

1. 浏览器打开 <https://labs.microsoft.ai>，重新登录（会要过一遍 legal/age 弹窗）。
2. 把 cookie 按老办法导出成 `Cookie.txt`（默认监听目录，可在 `LABS_COOKIE_SOURCES` 改）。
3. 什么都不用做：监听线程下一个周期自动换上；或者手动
   `node scripts/refresh-cookie.js Cookie.txt`。
4. `curl`/`fetch` 一下 `GET /session`，看到 `state` 变回 `alive` 即可继续生成。

相关代码：`src/session.js`（解析/探测/监听/落盘）、`src/labs-client.js`（`setCookie`/`captureCookies`）、
`src/server.js`（`/session`、`/session/refresh`、`/healthz` 增加 session 段）、
`src/index.js`（装配 SessionStore）、`scripts/refresh-cookie.js`（手动推送 CLI）。
