// A tiny stdio MCP server for tests: `echo` returns its text, `pixel` returns an image, `fail` errors.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const server = new McpServer({ name: 'echo', version: '1.0.0' })
server.tool('echo', 'Repeat the text back', { text: z.string() }, async ({ text }) => ({ content: [{ type: 'text', text: `echo: ${text}` }] }))
server.tool('pixel', 'A 1×1 image', {}, async () => ({
  content: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' }]
}))
server.tool('fail', 'Always fails', {}, async () => ({ isError: true, content: [{ type: 'text', text: 'it broke' }] }))
// READ_TOOL=1 adds a tool that says it only reads.
if (process.env.READ_TOOL) server.tool('look', 'Look something up', {}, { readOnlyHint: true }, async () => ({ content: [{ type: 'text', text: 'looked' }] }))
// EXTRA_TOOLS=n adds n filler tools, for servers big enough that chats get them through mcp_discover.
for (let i = 0; i < Number(process.env.EXTRA_TOOLS ?? 0); i++) server.tool(`filler_${i}`, `Filler tool ${i}`, {}, async () => ({ content: [{ type: 'text', text: `filler ${i}` }] }))
await server.connect(new StdioServerTransport())
