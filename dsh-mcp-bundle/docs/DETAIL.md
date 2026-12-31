# Labs 生图、语音与转写（MCP）

通过本地 MCP 服务（stdio）接入 MAI Labs 生成能力，工具以 mcp__labs__* 出现：

- labs_image_generate — 文生图 / 参考图生图（最多 4 张参考图），PNG 保存到配置的输出目录（LABS_OUTPUT_DIR）
- labs_voice_generate — 文本转语音（MAI Voice），音频保存到同一目录
- labs_transcribe — 语音转文字（MAI Transcribe，MP3/WAV，≤10 MiB），返回转写文本
- labs_find_inspiration — 本地灵感库检索（435 手绘风格 + 541 GPT Image 2 案例 + 大宝荐封面合成器）
- labs_status — 网关健康检查、Cookie 配置状态与默认模型参数

实现：mcp/server.mjs（项目根目录下，MCP TypeScript SDK v2，stdio）。
首次调用时自动拉起本地 OpenAI 兼容网关（127.0.0.1:8789，start.sh）。
转写首次使用前需同意一次语音生物识别声明（等价于网页上传音频时点「继续」）：
node scripts/accept-audio-consent.js（在项目根目录运行）
Cookie 续期：配置过自动续期（scripts/vnc-login.js 一次登录 + 网关静默刷新）后无需手动处理。
手动兜底：浏览器重新登录 labs.microsoft.ai，导出 Cookie 到 Cookie 源文件
（项目根目录 Cookie.txt，或 LABS_COOKIE_SOURCES 指定的路径），网关会自动读取。
