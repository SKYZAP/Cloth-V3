import { RISK } from './risk-text'

const NODE_PM = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cnpm'])
const RUN_OTHER = new Set(['exec', 'dlx', 'x'])
const BOOL_FLAG = /^(--(json|provenance|no-git-checks|recursive|ignore-scripts|force|verbose|yes|allow-dirty|no-verify|locked|offline|frozen|workspaces|silent|quiet|include-workspace-root)|-(r|f|y|q|v|ws))$/

const isFlag = (w: string) => w.startsWith('-') && w.length > 1

function commands(words: string[]): { name: string; at: number }[] {
  const out: { name: string; at: number }[] = []
  for (const [at, w] of words.entries()) {
    if (isFlag(w)) continue
    out.push({ name: w.toLowerCase(), at })
    if (at === 0 || !isFlag(words[at - 1]) || words[at - 1].includes('=')) break
  }
  return out
}

function dryRun(words: string[], short?: string): boolean {
  const end = words.indexOf('--')
  const args = end < 0 ? words : words.slice(0, end)
  if (args.some((w) => /^--(no-dry-run|dry-run=(?!true$).*)$/i.test(w))) return false
  return args.some((w, i) => {
    if (w !== '--dry-run' && w !== '--dry-run=true' && w !== short) return false
    const before = args[i - 1]
    if (before && isFlag(before) && !before.includes('=') && !BOOL_FLAG.test(before)) return false
    return !/^(false|0|no|null)$/i.test(args[i + 1] ?? '')
  })
}

const shortFor = (full: string, least: number, w: string) => w.length >= least && full.startsWith(w)

function nodeReason(pm: string, args: string[]): string | null {
  const npm = pm === 'npm' || pm === 'cnpm'
  for (const { name, at } of commands(args)) {
    const rest = args.slice(at + 1)
    const next = commands(rest)
    if (name === 'publish' || (npm && shortFor('publish', 2, name))) return pm !== 'yarn' && dryRun(args) ? null : RISK.publish
    if (name === 'unpublish' || (npm && shortFor('unpublish', 3, name))) return pm !== 'yarn' && dryRun(args) ? null : RISK.publishChange
    if (name === 'deprecate' || name === 'undeprecate' || (npm && shortFor('deprecate', 3, name))) return RISK.publishChange
    if (/^(dist-tags?|tag)$/.test(name) && next.some((n) => /^(add|set|rm|remove|del)$/.test(n.name))) return RISK.publishChange
    if (/^(owner|author)$/.test(name) && next.some((n) => /^(add|rm|remove)$/.test(n.name))) return RISK.publishChange
    if (name === 'access' && next.some((n) => /^(set|grant|revoke|public|restricted|edit)$/.test(n.name))) return RISK.publishChange
    if (pm === 'yarn' && name === 'npm') {
      const why = nodeReason('yarn', rest)
      return why && next.some((n) => n.name === 'publish') && dryRun(rest) ? null : why
    }
    if (pm === 'yarn' && name === 'workspace') return nodeReason('yarn', rest.slice(1))
    if (pm === 'yarn' && name === 'workspaces' && rest.some((w) => w.toLowerCase() === 'publish')) return RISK.publish
    if (RUN_OTHER.has(name)) {
      const from = rest.findIndex((w) => !isFlag(w))
      const why = from < 0 ? null : publishReason(program(rest[from]), rest.slice(from))
      if (why) return why
    }
  }
  return null
}

const program = (w: string) =>
  w
    .replace(/^.*[\\/]/, '')
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/, '')

const IMAGE_GROUPS = new Set(['image', 'manifest', 'compose', 'artifact'])
const IMAGE_BUILDS = new Set(['build', 'buildx', 'builder', 'bake', 'compose'])

function imageReason(args: string[]): string | null {
  for (const { name, at } of commands(args)) {
    const rest = args.slice(at + 1)
    if (name === 'push') return RISK.publishImage
    if (IMAGE_GROUPS.has(name) && commands(rest).some((n) => n.name === 'push')) return RISK.publishImage
    if (IMAGE_BUILDS.has(name) && rest.some((w) => /^--push(=(?!false$).*)?$/i.test(w) || /(^|[,=])(type=registry|push=true)(,|$)/i.test(w))) return RISK.publishImage
  }
  return null
}

const GH_GROUPS = new Set(['pr', 'issue', 'release', 'repo', 'workflow', 'run', 'secret', 'variable', 'label', 'gist', 'project', 'cache', 'discussion', 'agent-task'])
const GH_READS = new Set(['view', 'list', 'ls', 'status', 'diff', 'checks', 'checkout', 'co', 'clone', 'download', 'watch', 'set-default', 'verify', 'verify-asset', 'get', 'item-list', 'field-list'])
const GH_NESTED = new Set(['deploy-key', 'autolink', 'license', 'gitignore'])
const GH_VALUE = /^(-R|--repo)$/
const API_LONG = new Set(['--method', '--field', '--raw-field', '--input', '--header', '--jq', '--template', '--preview', '--cache', '--hostname'])
const API_SHORT = new Set(['X', 'f', 'F', 'H', 'q', 't', 'p'])

function apiWrites(args: string[]): boolean {
  const methods: string[] = []
  let fields = false
  const seen = (flag: string, value: string) => {
    if (flag === 'X' || flag === '--method') methods.push(value.toUpperCase())
    if (['f', 'F', '--field', '--raw-field', '--input'].includes(flag)) fields = true
  }
  for (let i = 0; i < args.length; i++) {
    const w = args[i]
    if (w === '--') break
    if (w.startsWith('--')) {
      const eq = w.indexOf('=')
      const flag = eq < 0 ? w : w.slice(0, eq)
      if (API_LONG.has(flag)) seen(flag, eq < 0 ? (args[++i] ?? '') : w.slice(eq + 1))
      continue
    }
    if (!isFlag(w)) continue
    for (let k = 1; k < w.length; k++) {
      if (!API_SHORT.has(w[k])) continue
      const inline = w.slice(k + 1).replace(/^=/, '')
      seen(w[k], inline || (args[++i] ?? ''))
      break
    }
  }
  return methods.length ? methods.some((m) => m !== 'GET' && m !== 'HEAD') : fields
}

function githubReason(args: string[]): string | null {
  const words = args.filter((w, i) => !GH_VALUE.test(w) && !(i > 0 && GH_VALUE.test(args[i - 1])))
  const group = commands(words).find((c) => c.name === 'api' || GH_GROUPS.has(c.name))
  if (!group) return null
  const rest = words.slice(group.at + 1)
  if (group.name === 'api') return apiWrites(args.slice(args.findIndex((w) => w.toLowerCase() === 'api') + 1)) ? RISK.github : null
  const verbs = commands(rest)
  if (!verbs.length) return null
  const last = verbs[verbs.length - 1]
  const after = rest.slice(last.at + 1)
  if (after.length === 1 && /^(-h|--help)$/.test(after[0])) return null
  if (GH_NESTED.has(last.name)) return commands(after).every((n) => GH_READS.has(n.name)) ? null : RISK.github
  return verbs.every((v) => GH_READS.has(v.name)) ? null : RISK.github
}

export function publishReason(p: string, words: string[]): string | null {
  const args = words.slice(1)
  if (NODE_PM.has(p)) return nodeReason(p, args)
  if (p === 'gh') return githubReason(args)
  if (p === 'docker' || p === 'podman') return imageReason(args)
  if (p === 'docker-compose' || p === 'podman-compose') return imageReason(['compose', ...args])
  if (p === 'python' || p === 'python3' || p === 'py') {
    const m = args.indexOf('-m')
    return m >= 0 && args[m + 1] === 'twine' ? publishReason('twine', args.slice(m + 1)) : null
  }
  const names = commands(p === 'cargo' ? args.filter((w) => !w.startsWith('+')) : args).map((c) => c.name)
  if (p === 'twine') return names.includes('upload') ? RISK.publish : null
  if (p === 'gem') return names.includes('push') ? RISK.publish : names.includes('yank') ? RISK.publishChange : null
  if (p === 'cargo') {
    if (names.includes('publish')) return dryRun(args, '-n') ? null : RISK.publish
    if (names.includes('yank')) return RISK.publishChange
    return names.includes('owner') && args.some((w) => /^(-a|-r|--add|--remove)/.test(w)) ? RISK.publishChange : null
  }
  if (p === 'uv' || p === 'poetry') return names.includes('publish') && !dryRun(args) ? RISK.publish : null
  return null
}
