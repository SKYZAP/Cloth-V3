export function promptFromSteps(steps: string[], tell: string | null | undefined): string {
  const list = steps.map((s) => s.trim()).filter(Boolean)
  const task = list.length > 1 ? list.map((s, i) => `${i + 1}. ${s}`).join('\n') : (list[0] ?? '')
  const report = tell?.trim()
  return report ? `${task}\n\nWhen to tell me: ${report}` : task
}

const CHAINED = /[;&|`<>\n]|\$\(/
const RISKY = new Set(['sudo', 'su', 'rm', 'del', 'format', 'mkfs', 'dd', 'chmod', 'chown', 'shutdown', 'reboot', 'curl', 'wget', 'ssh', 'eval', 'exec', 'env', 'xargs'])
const OPEN_ENDED = new Set(['sh', 'bash', 'zsh', 'cmd', 'powershell', 'pwsh', 'node', 'python', 'python3', 'ruby', 'perl', 'deno', 'bun', 'npx', 'npm', 'pnpm', 'yarn', 'git', 'docker', 'make'])

export function suggestedCommands(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const clean = raw
    .filter((c): c is string => typeof c === 'string')
    .map((c) => c.trim().replace(/[ \t]+/g, ' '))
    .filter((c) => {
      const words = c.split(' ')
      if (!c || c.length > 80 || CHAINED.test(c) || RISKY.has(words[0].toLowerCase())) return false
      return words.length > 1 ? !/^-+(c|e|command|eval)$/i.test(words[1]) : !OPEN_ENDED.has(words[0].toLowerCase())
    })
  return [...new Set(clean)].slice(0, 6)
}
