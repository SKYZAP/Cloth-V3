import type { McpDiscoverEntry } from './client'

const LISTED = 40

export function discoverText(entries: McpDiscoverEntry[], { load, loadedNew, alreadyLoaded }: { load: boolean; loadedNew: boolean; alreadyLoaded: boolean }): string {
  const lines: string[] = []
  for (const e of entries) {
    lines.push(`### ${e.serverName} (${e.state}${e.loaded && load ? ', tools loaded' : ''})`)
    if (!e.tools.length) lines.push('- (no matching tools)')
    for (const t of e.tools.slice(0, LISTED)) lines.push(`- \`${t.toolName}\`: ${t.description || t.name}${t.readOnly ? ' [read-only]' : ''}`)
    if (e.tools.length > LISTED) lines.push(`- … and ${e.tools.length - LISTED} more`)
  }
  const sample = entries.find((e) => e.tools.length)?.tools[0].toolName
  const hint = sample ? ` (e.g. \`${sample}\`)` : ''
  if (loadedNew) lines.push('', `Loaded tools are now active and callable directly by their exact names above${hint} on your next step. Do not call mcp_discover again for these servers.`)
  else if (alreadyLoaded) lines.push('', `These tools are ALREADY loaded and callable right now by their exact names above${hint}. Call them directly instead of calling mcp_discover again.`)
  return lines.join('\n')
}
