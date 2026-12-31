import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bringSpec, claimSpecsDir, specsDir, verificationSkill } from '../src/main/agent/specs'

const folder = (name = 'cloth-specs-') => mkdtempSync(join(tmpdir(), name))
const slashes = (p: string) => p.replace(/\\/g, '/')

describe('where specs are kept', () => {
  it('uses the project name under the config folder, and creates nothing just by asking', () => {
    const config = folder()
    const project = join(folder(), 'shop')
    mkdirSync(project)
    expect(specsDir(config, project)).toBe(slashes(join(config, 'shop', 'specs')))
    expect(existsSync(join(config, 'shop'))).toBe(false)
    expect(claimSpecsDir(config, project)).toBe(specsDir(config, project))
    expect(existsSync(join(config, 'shop', 'specs'))).toBe(true)
  })

  it('gives another project of the same name, and one named like a Cloth folder, its own folder', () => {
    const config = folder()
    const [a, b, agents] = [join(folder(), 'shop'), join(folder(), 'shop'), join(folder(), 'Agents')]
    for (const dir of [a, b, agents]) mkdirSync(dir)
    claimSpecsDir(config, a)
    expect(basename(join(claimSpecsDir(config, b), '..'))).toBe('shop-2')
    expect(basename(join(claimSpecsDir(config, a), '..'))).toBe('shop')
    expect(basename(join(claimSpecsDir(config, agents), '..'))).toBe('Agents-2')
  })

  it('shares one folder between a repository, its subfolders and its worktrees', () => {
    const config = folder()
    const repo = join(folder(), 'shop')
    mkdirSync(join(repo, 'packages'), { recursive: true })
    const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, stdio: 'pipe' })
    g('init', '-q')
    g('commit', '--allow-empty', '-qm', 'start')
    const tree = join(folder(), 'copy')
    g('worktree', 'add', '-q', tree)
    const specs = claimSpecsDir(config, repo)
    expect(claimSpecsDir(config, join(repo, 'packages'))).toBe(specs)
    expect(claimSpecsDir(config, tree)).toBe(specs)
  })

  it('knows a project however its path is written, as with a link or a short Windows name', () => {
    const [config, real] = [folder(), folder()]
    mkdirSync(join(real, 'shop'))
    const link = join(folder(), 'link')
    symlinkSync(real, link, 'junction')
    expect(claimSpecsDir(config, join(real, 'shop'))).toBe(claimSpecsDir(config, join(link, 'shop')))
  })

  it('brings a spec that was started inside the project, once', async () => {
    const [project, specs] = [folder(), folder()]
    mkdirSync(join(project, 'docs/specs/feat'), { recursive: true })
    writeFileSync(join(project, 'docs/specs/feat/spec.md'), 'one')
    await bringSpec(project, specs, 'feat')
    writeFileSync(join(project, 'docs/specs/feat/spec.md'), 'two')
    await bringSpec(project, specs, 'feat')
    expect(readFileSync(join(specs, 'feat/spec.md'), 'utf8')).toBe('one')
  })

  it('finds the verification skill in any of the skill folders', async () => {
    const project = folder()
    expect(await verificationSkill(project)).toBeNull()
    mkdirSync(join(project, '.claude/skills/verify-shop'), { recursive: true })
    writeFileSync(join(project, '.claude/skills/verify-shop/SKILL.md'), 'x')
    expect(await verificationSkill(project)).toBe('.claude/skills/verify-shop/SKILL.md')
  })
})
