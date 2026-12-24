export type SetupFor = 'claude-code' | 'cursor' | 'copilot' | 'claude-desktop' | 'other'

export const SETUPS: readonly { id: SetupFor; name: string; where: string }[] = [
  { id: 'claude-code', name: 'Claude Code', where: 'Run this once in a terminal. Add --scope user to use it in every project.' },
  { id: 'cursor', name: 'Cursor', where: 'Add this to ~/.cursor/mcp.json, or to .cursor/mcp.json in a project.' },
  { id: 'copilot', name: 'GitHub Copilot', where: 'Add this to ~/.copilot/mcp-config.json, which the Copilot CLI and VS Code both read, or to .mcp.json in a project.' },
  { id: 'claude-desktop', name: 'Claude Desktop', where: 'Add this to claude_desktop_config.json. Claude Desktop reaches Cloth through mcp-remote.' },
  { id: 'other', name: 'Another app', where: 'For scripts. Any app that can send this header can connect.' }
]

const json = (value: unknown) => JSON.stringify(value, null, 2)

export function appSetup(app: SetupFor, url: string, key: string): string {
  const bearer = `Bearer ${key}`
  switch (app) {
    case 'claude-code':
      return `claude mcp add --transport http cloth ${url} --header "Authorization: ${bearer}"`
    case 'cursor':
      return json({ mcpServers: { cloth: { url, headers: { Authorization: bearer } } } })
    case 'copilot':
      return json({ mcpServers: { cloth: { type: 'http', url, headers: { Authorization: bearer }, tools: ['*'] } } })
    case 'claude-desktop':
      return json({ mcpServers: { cloth: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', `Authorization:${bearer}`] } } })
    case 'other':
      return `curl -s ${url} \\\n  -H "content-type: application/json" -H "accept: application/json, text/event-stream" \\\n  -H "Authorization: ${bearer}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"rag_search","arguments":{"query":"getting started"}}}'`
  }
}

const APP_NAMES: [RegExp, string, SetupFor][] = [
  [/^claude[- ]code/i, 'Claude Code', 'claude-code'],
  [/^cursor/i, 'Cursor', 'cursor'],
  [/^claude-ai|^claude desktop/i, 'Claude Desktop', 'claude-desktop'],
  [/^mcp-remote/i, 'Claude Desktop (mcp-remote)', 'claude-desktop'],
  [/^vscode|visual studio code/i, 'VS Code', 'copilot'],
  [/copilot/i, 'GitHub Copilot', 'copilot'],
  [/^curl/i, 'curl', 'other']
]

export const appName = (raw: string): string => APP_NAMES.find(([re]) => re.test(raw))?.[1] ?? raw
export const setupFor = (raw: string): SetupFor => APP_NAMES.find(([re]) => re.test(raw))?.[2] ?? 'other'
