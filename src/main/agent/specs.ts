import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { cp, readdir } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { absent, absentSync } from '@shared/failures'

const OWNER = 'project.json'
const TAKEN = new Set(['agents', 'rules', 'plans', 'skills'])
const SKILL_FOLDERS = ['.agents/skills', '.claude/skills', '.cursor/skills', '.pi/skills']
export const OLD_SPECS = 'docs/specs'

const slashes = (path: string) => path.split(sep).join('/')
const real = (path: string) => absentSync(() => realpathSync.native(path), path, 'reading where a project is')
const same = (a: string, b: string) => {
  const [x, y] = [real(a), real(b)]
  return process.platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase()
}

export function projectRoot(folder: string): string {
  for (let dir = resolve(folder); ; dir = dirname(dir)) {
    const mark = join(dir, '.git')
    if (existsSync(mark)) {
      if (statSync(mark).isDirectory()) return dir
      const at = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(mark, 'utf8'))?.[1]
      const main = at && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(dir, at))?.[1]
      return main || dir
    }
    if (dirname(dir) === dir) return resolve(folder)
  }
}

const ownerOf = (dir: string) => absentSync(() => (JSON.parse(readFileSync(join(dir, OWNER), 'utf8')) as { folder?: string }).folder ?? null, null, 'reading whose specs these are')

function projectDir(configDir: string, folder: string): { dir: string; root: string } {
  const root = projectRoot(folder)
  const name = basename(root).replace(/[^\p{L}\p{N}._ -]+/gu, '-').replace(/^[. ]+|[. ]+$/g, '') || 'project'
  for (let n = TAKEN.has(name.toLowerCase()) ? 2 : 1; ; n++) {
    const dir = join(configDir, n === 1 ? name : `${name}-${n}`)
    if (!existsSync(dir)) return { dir, root }
    const owner = ownerOf(dir)
    if (owner && same(owner, root)) return { dir, root }
  }
}

export function specsDir(configDir: string, folder: string): string {
  return slashes(join(projectDir(configDir, folder).dir, 'specs'))
}

export function claimSpecsDir(configDir: string, folder: string): string {
  const { dir, root } = projectDir(configDir, folder)
  mkdirSync(join(dir, 'specs'), { recursive: true })
  if (!existsSync(join(dir, OWNER))) writeFileSync(join(dir, OWNER), `${JSON.stringify({ folder: root }, null, 2)}\n`)
  return slashes(join(dir, 'specs'))
}

export function isSpecProject(dir: string): boolean {
  return existsSync(join(dir, OWNER)) && existsSync(join(dir, 'specs'))
}

export async function bringSpec(workspace: string, specs: string, slug: string | null): Promise<void> {
  if (!slug) return
  const from = join(workspace, ...OLD_SPECS.split('/'), slug)
  if (existsSync(join(specs, slug)) || !existsSync(from)) return
  await cp(from, join(specs, slug), { recursive: true })
}

export function underSpecs(specs: string | null | undefined, path: string): boolean {
  if (!specs) return false
  const rel = relative(resolve(specs), resolve(path))
  return rel !== '' && !rel.startsWith('..') && resolve(specs, rel) === resolve(path)
}

export async function verificationSkill(workspace: string): Promise<string | null> {
  for (const base of SKILL_FOLDERS) {
    const names = await readdir(join(workspace, ...base.split('/'))).catch(absent<string[]>([]))
    const hit = names.sort().find((n) => n.startsWith('verify-') && existsSync(join(workspace, ...base.split('/'), n, 'SKILL.md')))
    if (hit) return `${base}/${hit}/SKILL.md`
  }
  return existsSync(join(workspace, 'docs', 'verify', 'README.md')) ? 'docs/verify/README.md' : null
}
