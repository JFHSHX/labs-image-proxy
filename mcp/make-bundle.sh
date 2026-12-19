#!/bin/bash
set -e
B=/root/workspace/labs-image-proxy/dsh-mcp-bundle
mkdir -p "$B/locale" "$B/docs"

cat > "$B/package.json" <<'EOF'
{
  "name": "@local/labs-mcp",
  "version": "0.2.0",
  "private": true,
  "type": "module",
  "exports": { "./locale/*.json": "./locale/*.json", "./icon": "./icon.svg" },
  "files": ["cordis.patch.yml", "locale/*.json", "docs", "icon.svg"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
EOF

cat > "$B/cordis.patch.yml" <<'EOF'
- insert:
    - id: labs-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: labs
        transport: stdio
        command: /usr/local/bin/node
        args:
          - /root/workspace/labs-image-proxy/mcp/server.mjs
        cwd: /root/workspace/labs-image-proxy
        env:
          PATH: /usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
          HOME: /root
        toolCallTimeoutMs: 240000
        failOnStartupError: true
EOF

cat > "$B/icon.svg" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4f46e5"/>
      <stop offset="1" stop-color="#9333ea"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="56" fill="url(#bg)"/>
  <rect x="52" y="64" width="152" height="112" rx="14" fill="none" stroke="#ffffff" stroke-width="12"/>
  <circle cx="98" cy="102" r="13" fill="#fbbf24"/>
  <path d="M64 164 L110 118 L142 150 L166 126 L192 152 L192 164 Z" fill="#ffffff"/>
  <path d="M196 44 L202 60 L218 66 L202 72 L196 88 L190 72 L174 66 L190 60 Z" fill="#fde68a"/>
</svg>
EOF

cat > "$B/docs/DETAIL.md" <<'EOF'
# Labs 生图、语音与转写（MCP）

通过本地 MCP 服务（stdio）接入 MAI Labs 生成能力，工具以 mcp__labs__* 出现：

- labs_image_generate — 文生图 / 参考图生图（最多 4 张参考图），PNG 保存到 /sdcard/Download/DSH-Go
- labs_voice_generate — 文本转语音（MAI Voice），音频保存到同一目录
- labs_transcribe — 语音转文字（MAI Transcribe，MP3/WAV，≤10 MiB），返回转写文本
- labs_find_inspiration — 本地灵感库检索（435 手绘风格 + 541 GPT Image 2 案例 + 大宝荐封面合成器）
- labs_status — 网关健康检查、Cookie 配置状态与默认模型参数

实现：/root/workspace/labs-image-proxy/mcp/server.mjs（MCP TypeScript SDK v2，stdio）。
首次调用时自动拉起本地 OpenAI 兼容网关（127.0.0.1:8789，start.sh）。
转写首次使用前需同意一次语音生物识别声明（等价于网页上传音频时点「继续」）：
node /root/workspace/labs-image-proxy/scripts/accept-audio-consent.js
Cookie 过期时请到浏览器重新登录 labs.microsoft.ai 并导出 Cookie 到
/sdcard/ans/Cookie.txt（网关会自动读取），或运行
node /root/workspace/labs-image-proxy/scripts/refresh-cookie.js /sdcard/ans/Cookie.txt
EOF

write_locale() {
  local file="$1" title="$2" desc="$3"
  printf '{\n  "meta": {\n    "title": "%s",\n    "description": "%s",\n    "detail": "docs/DETAIL.md"\n  }\n}\n' "$title" "$desc" > "$B/locale/$file"
}

write_locale en.json "Labs image, voice & transcription (MCP)" "Bridges MAI Labs image generation, voice synthesis, and speech-to-text over a local stdio MCP server."
write_locale zh.json "Labs 生图、语音与转写（MCP）" "通过本地 stdio MCP 服务接入 MAI Labs 生图、语音合成与语音转写。"
write_locale de.json "Labs-Bilder, Sprache & Transkription (MCP)" "Bindet MAI-Labs-Bildgenerierung, Sprachsynthese und Transkription über einen lokalen stdio-MCP-Server an."
write_locale es.json "Imágenes, voz y transcripción de Labs (MCP)" "Conecta la generación de imágenes, la voz y la transcripción de MAI Labs mediante un servidor MCP stdio local."
write_locale fr.json "Images, voix et transcription Labs (MCP)" "Connecte la génération d'images, la voix et la transcription MAI Labs via un serveur MCP stdio local."
write_locale ja.json "Labs 画像・音声・文字起こし（MCP）" "ローカルの stdio MCP サーバー経由で MAI Labs の画像生成、音声合成、文字起こしを利用します。"
write_locale pt.json "Imagens, voz e transcrição do Labs (MCP)" "Conecta a geração de imagens, a voz e a transcrição do MAI Labs por um servidor MCP stdio local."
write_locale ru.json "Изображения, голос и транскрипция Labs (MCP)" "Подключает генерацию изображений, голос и транскрипцию MAI Labs через локальный stdio MCP-сервер."

cat > "$B/docs/preview.svg" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
  <rect width="640" height="360" rx="24" fill="#0f172a"/>
  <text x="40" y="64" font-family="sans-serif" font-size="28" font-weight="700" fill="#e2e8f0">mcp__labs__*</text>
  <g font-family="monospace" font-size="20" fill="#94a3b8">
    <text x="40" y="112">labs_image_generate</text>
    <text x="40" y="148">labs_voice_generate</text>
    <text x="40" y="184">labs_transcribe</text>
    <text x="40" y="220">labs_find_inspiration</text>
    <text x="40" y="256">labs_status</text>
  </g>
  <text x="40" y="316" font-family="sans-serif" font-size="18" fill="#64748b">stdio · local gateway 127.0.0.1:8789 · auto-start</text>
  <rect x="440" y="96" width="160" height="120" rx="12" fill="none" stroke="#6366f1" stroke-width="6"/>
  <circle cx="480" cy="132" r="12" fill="#fbbf24"/>
  <path d="M452 204 L492 160 L524 192 L548 168 L588 204 Z" fill="#6366f1"/>
</svg>
EOF

node <<'NODEEOF'
const fs = require('fs');
const B = '/root/workspace/labs-image-proxy/dsh-mcp-bundle';
JSON.parse(fs.readFileSync(B + '/package.json', 'utf8'));
for (const f of fs.readdirSync(B + '/locale')) JSON.parse(fs.readFileSync(B + '/locale/' + f, 'utf8'));
console.log('JSON ok');
NODEEOF
find "$B" -type f | sort
