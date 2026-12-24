import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { AutomationWatch } from '@shared/types'
import type { McpClientService } from '../mcp/client'
import { git } from '../panel/git'

export async function probe(w: AutomationWatch, mcp: McpClientService | null | undefined): Promise<string> {
  if (w.kind === 'git') {
    const repo = w.repo.trim()
    if (!existsSync(repo)) return '(missing repo)'
    if (w.event === 'commits') {
      const res = await git(repo, ['log', '-n', '5', '--oneline'])
      return res.stdout.trim() || '(no commits)'
    }
    const head = await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const status = await git(repo, ['status', '--short'])
    return `${w.event}:${head.stdout.trim()}\n${status.stdout.trim()}`
  }
  if (w.kind === 'file') {
    const target = w.path.trim()
    if (!existsSync(target)) return '(missing)'
    const st = statSync(target)
    if (!st.isDirectory()) return `${target}:${st.size}:${Math.trunc(st.mtimeMs)}`
    const entries = readdirSync(target, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.'))
      .slice(0, 200)
      .map((e) => {
        const full = join(target, e.name)
        const est = statSync(full)
        return `${e.name}:${est.size}:${Math.trunc(est.mtimeMs)}`
      })
      .sort()
    return entries.join('\n') || '(empty)'
  }
  if (w.kind === 'mcp') {
    if (!mcp) throw new Error('MCP servers are not available here')
    return mcp.call(w.serverId, w.tool, w.args)
  }
  const res = await fetch(w.url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'Cloth automation' } })
  if (!res.ok) throw new Error(`${w.url} answered ${res.status}`)
  const body = await res.text()
  return /<html|<body|<div/i.test(body)
    ? body
        .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : body.trim()
}
