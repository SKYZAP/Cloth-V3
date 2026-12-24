import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { currentBranch, gitBranches, gitCreateBranch, gitStatus, gitSwitch, gitWorktrees, parseBranches, parseWorktrees } from '../src/main/panel/git'

const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'pipe' })
    return true
  } catch {
    return false
  }
})()

function repos(): { origin: string; clone: string; run(cwd: string, ...args: string[]): string } {
  const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString()
  const setup = (dir: string) => {
    run(dir, 'config', 'user.email', 'test@example.com')
    run(dir, 'config', 'user.name', 'Test')
    run(dir, 'config', 'commit.gpgsign', 'false')
  }
  const origin = mkdtempSync(join(tmpdir(), 'cloth-branches-'))
  run(origin, 'init', '-q', '-b', 'main')
  setup(origin)
  writeFileSync(join(origin, 'a.txt'), 'one\n')
  run(origin, 'add', '-A')
  run(origin, 'commit', '-q', '-m', 'first')
  run(origin, 'branch', 'feature/login')
  const clone = mkdtempSync(join(tmpdir(), 'cloth-clone-'))
  run(clone, 'clone', '-q', origin, '.')
  setup(clone)
  return { origin, clone, run }
}

describe.skipIf(!hasGit)('the branch a project folder is on', () => {
  it('names the branch, also before the first commit, and nothing when detached or without git', async () => {
    const { clone, run } = repos()
    expect(await currentBranch(clone)).toBe('main')
    run(clone, 'checkout', '-q', '-b', 'feature/new-sidebar')
    expect(await currentBranch(clone)).toBe('feature/new-sidebar')
    run(clone, 'checkout', '-q', '--detach')
    expect(await currentBranch(clone)).toBeNull()
    const fresh = mkdtempSync(join(tmpdir(), 'cloth-fresh-'))
    expect(await currentBranch(fresh)).toBeNull()
    expect(await currentBranch(join(fresh, 'gone'))).toBeNull()
    run(fresh, 'init', '-q', '-b', 'main')
    expect(await currentBranch(fresh)).toBe('main')
  })
})

describe('git branches in the panel', () => {
  it('lists local branches, then remote ones with no local branch, without HEAD', () => {
    const out = [
      'refs/heads/main\x1f*\x1forigin/main\x1f2 hours ago',
      'refs/heads/fix\x1f \x1f\x1f3 days ago',
      'refs/remotes/origin/HEAD\x1f \x1f\x1f2 hours ago',
      'refs/remotes/origin/main\x1f \x1f\x1f2 hours ago',
      'refs/remotes/origin/fix\x1f \x1f\x1f3 days ago',
      'refs/remotes/origin/feature/login\x1f \x1f\x1f5 days ago'
    ].join('\n')
    expect(parseBranches(out)).toEqual([
      { name: 'main', current: true, remote: false, upstream: 'origin/main', when: '2 hours ago' },
      { name: 'fix', current: false, remote: false, upstream: null, when: '3 days ago' },
      { name: 'origin/feature/login', current: false, remote: true, upstream: null, when: '5 days ago' }
    ])
  })

  it.skipIf(!hasGit)('creates a branch, switches back, and checks out a remote one as a tracking branch', async () => {
    const { clone, run } = repos()
    expect((await gitBranches(clone)).map((b) => b.name)).toEqual(['main', 'origin/feature/login'])

    writeFileSync(join(clone, 'a.txt'), 'changed\n')
    await gitCreateBranch(clone, 'try-it')
    const status = await gitStatus(clone)
    expect(status.branch).toBe('try-it')
    expect(status.files.map((f) => f.path)).toEqual(['a.txt'])

    await gitSwitch(clone, 'main', false)
    expect((await gitStatus(clone)).branch).toBe('main')

    await gitSwitch(clone, 'origin/feature/login', true)
    expect((await gitStatus(clone)).branch).toBe('feature/login')
    expect(run(clone, 'rev-parse', '--abbrev-ref', '@{u}').trim()).toBe('origin/feature/login')
    expect((await gitBranches(clone)).filter((b) => b.remote)).toEqual([])
  })

  it.skipIf(!hasGit)('says what to do when a name is bad or taken, or changes would be overwritten', async () => {
    const { clone, run } = repos()
    await expect(gitCreateBranch(clone, 'has space')).rejects.toThrow(/can’t be a branch name/)
    await expect(gitCreateBranch(clone, 'main')).rejects.toThrow(/already a branch called main/)
    run(clone, 'switch', '-q', '-c', 'other')
    writeFileSync(join(clone, 'a.txt'), 'other\n')
    run(clone, 'commit', '-q', '-am', 'other')
    run(clone, 'switch', '-q', 'main')
    writeFileSync(join(clone, 'a.txt'), 'mine\n')
    await expect(gitSwitch(clone, 'other', false)).rejects.toThrow(/Commit or discard your changes first/)
  })

  it('parses git worktree list porcelain output with main, linked, detached, bare and prunable entries', () => {
    const mainDir = mkdtempSync(join(tmpdir(), 'cloth-wt-main-'))
    const linkedDir = mkdtempSync(join(tmpdir(), 'cloth-wt-linked-'))
    const realMain = realpathSync.native(mainDir)
    const out = [
      `worktree ${mainDir}`,
      'HEAD 1234567890abcdef1234567890abcdef12345678',
      'branch refs/heads/main',
      '',
      `worktree ${linkedDir}`,
      'HEAD abcdef1234567890abcdef1234567890abcdef12',
      'branch refs/heads/feature/wt',
      '',
      'worktree /tmp/detached-wt',
      'HEAD deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      'detached',
      '',
      'worktree /tmp/missing-wt',
      'HEAD 0000000000000000000000000000000000000000',
      'prunable gitdir file points to non-existent location',
      ''
    ].join('\n')

    expect(parseWorktrees(out, realMain)).toEqual([
      { path: mainDir, branch: 'main', head: '1234567', main: true, current: true },
      { path: linkedDir, branch: 'feature/wt', head: 'abcdef1', main: false, current: false },
      { path: '/tmp/detached-wt', branch: null, head: 'deadbee', main: false, current: false },
      { path: '/tmp/missing-wt', branch: null, head: '0000000', main: false, current: false, prunable: true }
    ])
  })

  it.skipIf(!hasGit)('lists real git worktrees and explains when a branch is checked out in another worktree', async () => {
    const { clone, run } = repos()
    const wtDir = mkdtempSync(join(tmpdir(), 'cloth-wt-branch-'))
    run(clone, 'worktree', 'add', '-b', 'wt-topic', wtDir, 'main')

    const trees = await gitWorktrees(clone)
    expect(trees.length).toBe(2)
    expect(trees.find((w) => w.main)).toMatchObject({ branch: 'main', current: true })
    expect(trees.find((w) => !w.main)).toMatchObject({ branch: 'wt-topic', current: false })

    await expect(gitSwitch(clone, 'wt-topic', false)).rejects.toThrow(/already checked out in another worktree/i)
    run(clone, 'worktree', 'remove', '--force', wtDir)
  })
})
