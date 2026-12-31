#!/usr/bin/env node
// Labs MCP server (stdio transport).
// Exposes the Labs image / voice / inspiration tools from dsh-go-plugin/lib as MCP tools.
// The local OpenAI-compatible gateway (default http://127.0.0.1:8789) is started on demand
// by ensureServiceRunning (spawn start.sh detached, stdio ignored - safe for the MCP stdio channel).

import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv'
import { createLabsImageTool } from '../dsh-go-plugin/lib/tool.js'
import { createLabsVoiceTool } from '../dsh-go-plugin/lib/voice-tool.js'
import { createLabsTranscribeTool } from '../dsh-go-plugin/lib/transcribe-tool.js'
import { createLabsInspirationTool } from '../dsh-go-plugin/lib/inspiration-tool.js'
import { readHealth, resolveSettings, friendly } from '../dsh-go-plugin/lib/index.js'

const validator = new AjvJsonSchemaValidator()

const INSTRUCTIONS =
  'Labs generation backend (MAI Labs via a local OpenAI-compatible gateway). ' +
  'labs_image_generate creates images (optionally from reference images), ' +
  'labs_voice_generate creates speech audio, labs_transcribe converts speech audio ' +
  '(MP3/WAV) to text, labs_find_inspiration searches a local ' +
  'prompt-inspiration library, and labs_status reports backend health. ' +
  'Generated files are returned as Markdown file links, saved under the configured output directory. ' +
  'The gateway starts automatically on first use; if it reports a missing cookie, ask the user to refresh it.'

// Descriptions were written for the native dsh-go chat; adapt host-specific wording for MCP.
function adaptDescription(text) {
  return String(text ?? '')
    .replaceAll('Returns savedTo PNG paths and Markdown for the native dsh-go chat.', 'Returns savedTo PNG paths and Markdown file links.')
    .replaceAll('After success, call present_image with every path in savedTo, then include the returned Markdown verbatim in the final reply.', 'After success, show the saved files to the user with the host file-display capability (e.g. present or read_image) and include the returned Markdown in the final reply.')
    .replaceAll('Returns a saved audio file path and Markdown link for the native dsh-go chat. Do not call present_image; audio is not an image.', 'Returns a saved audio file path and Markdown link. Attach it to the reply as a file link; audio is not an image.')
}

function registerLabsTool(server, tool) {
  server.registerTool(
    tool.name,
    {
      description: adaptDescription(tool.description),
      inputSchema: fromJsonSchema(tool.parameters, validator),
    },
    async (args, extra) => {
      const signal = extra && typeof extra === 'object' ? extra.signal : undefined
      const value = await tool.execute({ ...(args ?? {}), signal })
      const blocks = tool.output?.render?.(args, value) ?? [{ type: 'text', text: JSON.stringify(value) }]
      return { content: blocks }
    }
  )
}

function buildServer() {
  const server = new McpServer(
    { name: 'labs', version: '0.2.0', title: 'Labs image, voice & transcription' },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
  )
  registerLabsTool(server, createLabsImageTool())
  registerLabsTool(server, createLabsVoiceTool())
  registerLabsTool(server, createLabsTranscribeTool())
  registerLabsTool(server, createLabsInspirationTool())
  server.registerTool(
    'labs_status',
    {
      description: 'Check the Labs generation backend: gateway reachability, cookie configuration and current defaults (model, size, voice, transcribe model). Use before debugging a failed Labs image, voice, or transcription request.',
      inputSchema: fromJsonSchema({ type: 'object', properties: {}, additionalProperties: false }, validator),
    },
    async () => {
      const settings = await resolveSettings()
      const health = await readHealth(settings)
      const report = {
        ...health,
        baseUrl: settings.baseUrl,
        model: settings.model,
        size: settings.size,
        voiceModel: settings.voiceModel,
        voice: settings.voice,
        style: settings.style,
        transcribeModel: settings.transcribeModel,
      }
      return { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] }
    }
  )
  return server
}

serveStdio(() => buildServer(), {
  onerror: (error) => {
    // stderr only: stdout is the MCP channel.
    process.stderr.write('[labs-mcp] ' + friendly(error, true) + '\n')
  },
})
