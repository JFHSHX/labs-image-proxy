# MAI Labs 上游协议记录

记录日期：2026-12-05。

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

## 同意与错误处理

- 401：更新 Cookie。
- 403：在浏览器完成登录、法律/年龄或图片上传同意，不自动代为接受。
- 451：参考附件需要 biometric/consent notice；先在浏览器完成，不自动代为接受。
- 429：遵守 `Retry-After` 与页面额度，不重试轰炸。
- 空 SSE、无图片、页面或响应结构改变：返回明确上游错误，不伪造成成功。
