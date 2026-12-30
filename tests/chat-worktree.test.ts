import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeServices } from './helpers'

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cloth-wt-'))
  const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  g('init', '-b', 'main')
  g('config', 'user.email', 'test@example.com')
  g('config', 'user.name', 'Test')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  g('add', '-A')
  g('commit', '-m', 'first')
  return dir
}

describe('worktree chats', () => {
  it('moves a chat into a worktree on its own branch and merges its work back', async () => {
    const { services } = makeServices()
    const folder = repo()
    const chat = services.chat.create({ workspace: folder, title: 'Add b' } as never)
    const st = await services.worktrees.start(chat.id)
    const s = services.chat.get(chat.id)
    expect(s.worktree).toMatchObject({ base: 'main', origin: folder, branch: st.branch })
    expect(st.branch).toMatch(/^cloth\/chat\//)
    expect(s.workspace).not.toBe(folder)
    writeFileSync(join(s.workspace!, 'b.txt'), 'two\n')
    expect(existsSync(join(folder, 'b.txt'))).toBe(false)
    expect((await services.worktrees.status(chat.id)).uncommitted).toBe(1)
    const r = await services.worktrees.finish(chat.id, 'merge')
    expect(r).toMatchObject({ action: 'merge', ok: true })
    expect(readFileSync(join(folder, 'b.txt'), 'utf8')).toMatch(/^two\r?\n$/)
    expect(services.chat.get(chat.id)).toMatchObject({ workspace: folder, worktree: null })
  }, 30_000)

  it('worktrees.status_whenTheBranchHasCommittedAndUncommittedWork_shouldListEveryChangedFile', async () => {
    const { services } = makeServices()
    const folder = repo()
    writeFileSync(join(folder, 'gone.txt'), 'x\n')
    execFileSync('git', ['add', '-A'], { cwd: folder })
    execFileSync('git', ['commit', '-m', 'second'], { cwd: folder })
    const chat = services.chat.create({ workspace: folder } as never)
    await services.worktrees.start(chat.id)
    const ws = services.chat.get(chat.id).workspace!
    const g = (...args: string[]) => execFileSync('git', args, { cwd: ws, stdio: 'pipe' })
    writeFileSync(join(ws, 'new.txt'), 'n\n')
    g('rm', '-q', 'gone.txt')
    g('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qam', 'work')
    g('add', 'new.txt')
    g('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qm', 'add new')
    writeFileSync(join(ws, 'a.txt'), 'changed\n')
    writeFileSync(join(ws, 'temp.txt'), 't\n')
    const st = await services.worktrees.status(chat.id)
    expect(st.files).toEqual([
      { path: 'a.txt', change: 'change' },
      { path: 'gone.txt', change: 'remove' },
      { path: 'new.txt', change: 'add' },
      { path: 'temp.txt', change: 'add' }
    ])
    await services.worktrees.finish(chat.id, 'discard')
  }, 30_000)

  it('chats stay in their folder: nothing moves them into a worktree before a run', async () => {
    const { services } = makeServices()
    const folder = repo()
    const chat = services.chat.create({ workspace: folder, permissions: 'manual' } as never)
    expect(services.worktrees.offered(chat.id)).toBe(true)
    expect(services.chat.get(chat.id).workspace).toBe(folder)
    expect(services.chat.get(chat.id).worktree ?? null).toBeNull()
    const planning = services.chat.create({ workspace: repo(), permissions: 'plan' } as never)
    expect(services.worktrees.offered(planning.id)).toBe(false)
  }, 30_000)

  it('worktrees.isolate_whenTheBranchHasNoChangesWaiting_shouldRefuseAndKeepTheChatInItsFolder', async () => {
    const { services } = makeServices()
    const folder = repo()
    const chat = services.chat.create({ workspace: folder, permissions: 'manual' } as never)
    await expect(services.worktrees.isolate(chat.id)).rejects.toThrow(/no changes waiting/)
    expect(services.chat.get(chat.id).workspace).toBe(folder)
    const plain = mkdtempSync(join(tmpdir(), 'cloth-plain-'))
    const outside = services.chat.create({ workspace: plain, permissions: 'manual' } as never)
    await expect(services.worktrees.isolate(outside.id)).rejects.toThrow()
    expect(services.chat.get(outside.id).worktree ?? null).toBeNull()
  }, 30_000)

  it('worktrees.isolate_whenTheBranchHasOtherChangesWaiting_shouldMoveTheChatOntoABranchOfItsOwn', async () => {
    const { services } = makeServices()
    const folder = repo()
    writeFileSync(join(folder, 'a.txt'), 'someone else is editing\n')
    const chat = services.chat.create({ workspace: folder, permissions: 'auto' } as never)
    const r = await services.worktrees.isolate(chat.id)
    expect(r.pending).toBe(1)
    const s = services.chat.get(chat.id)
    expect(s.worktree).toMatchObject({ base: 'main', origin: folder })
    expect(s.workspace).toBe(r.workspace)
    expect(readFileSync(join(r.workspace, 'a.txt'), 'utf8').replace(/\r/g, '')).toBe('one\n')
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('someone else is editing\n')
    expect(services.worktrees.offered(chat.id)).toBe(false)
    await services.worktrees.finish(chat.id, 'discard')
  }, 30_000)

  it('keeps the branch, or discards it, and goes back to the folder', async () => {
    const { services } = makeServices()
    const folder = repo()
    const chat = services.chat.create({ workspace: folder } as never)
    await services.worktrees.start(chat.id)
    writeFileSync(join(services.chat.get(chat.id).workspace!, 'c.txt'), 'three\n')
    const kept = await services.worktrees.finish(chat.id, 'keep')
    expect(kept.branch).toMatch(/^cloth\/chat\//)
    expect(execFileSync('git', ['branch', '--list', kept.branch!], { cwd: folder }).toString()).toContain(kept.branch!)
    expect(existsSync(join(folder, 'c.txt'))).toBe(false)

    await services.worktrees.start(chat.id)
    const tree = services.chat.get(chat.id).worktree!
    await services.worktrees.finish(chat.id, 'discard')
    expect(existsSync(tree.dir)).toBe(false)
    expect(execFileSync('git', ['branch', '--list', tree.branch], { cwd: folder }).toString()).toBe('')
    expect(services.chat.get(chat.id).workspace).toBe(folder)
  }, 30_000)

  it('refuses a folder that isn’t a git repository, and recovers a chat whose worktree is gone', async () => {
    const { services } = makeServices()
    const plain = mkdtempSync(join(tmpdir(), 'cloth-plain-'))
    const chat = services.chat.create({ workspace: plain } as never)
    await expect(services.worktrees.start(chat.id)).rejects.toThrow(/git repository/)
    services.chat.update(chat.id, { worktree: { root: plain, dir: join(plain, 'gone'), branch: 'cloth/chat/x', base: 'main', origin: plain }, workspace: join(plain, 'gone') })
    await services.worktrees.sweep()
    expect(services.chat.get(chat.id)).toMatchObject({ workspace: plain, worktree: null })
  })

  it('worktrees.switch_whenAChatLeavesItsWorktreeAndComesBack_shouldStillMergeItBack', async () => {
    const { services } = makeServices()
    const folder = repo()
    const chat = services.chat.create({ workspace: folder } as never)
    await services.worktrees.start(chat.id)
    const own = services.chat.get(chat.id).worktree!
    writeFileSync(join(own.dir, 'b.txt'), 'two\n')
    expect((await services.worktrees.switch(chat.id, folder)).worktree).toBeNull()
    expect(services.chat.get(services.chat.fork(chat.id).id).leftWorktrees ?? []).toEqual([])

    await services.worktrees.start(chat.id)
    const second = services.chat.get(chat.id).worktree!
    expect((await services.worktrees.switch(chat.id, own.dir)).worktree).toEqual(own)
    expect(await services.worktrees.finish(chat.id, 'merge')).toMatchObject({ ok: true })
    expect(existsSync(join(folder, 'b.txt'))).toBe(true)

    expect((await services.worktrees.switch(chat.id, second.dir)).worktree).toEqual(second)
    await services.worktrees.finish(chat.id, 'discard')
    const after = services.chat.get(chat.id)
    expect(after).toMatchObject({ worktree: null, leftWorktrees: [] })
    expect(realpathSync.native(after.workspace!)).toBe(realpathSync.native(folder))
  }, 30_000)

  it('worktrees.sweep_whenAWorktreeTheChatLeftIsGone_shouldForgetIt', async () => {
    const { services } = makeServices()
    const plain = mkdtempSync(join(tmpdir(), 'cloth-plain-'))
    const chat = services.chat.create({ workspace: plain } as never)
    services.chat.update(chat.id, { leftWorktrees: [{ root: plain, dir: join(plain, 'gone'), branch: 'cloth/chat/x', base: 'main', origin: plain }] })
    await services.worktrees.sweep()
    expect(services.chat.get(chat.id)).toMatchObject({ workspace: plain, leftWorktrees: [] })
  })

  it('switches non-destructively between main checkout and linked worktree, and rejects external paths', async () => {
    const { services } = makeServices()
    const folder = repo()
    const wtDir = mkdtempSync(join(tmpdir(), 'cloth-wt-switch-'))
    execFileSync('git', ['worktree', 'add', '-b', 'feature/wt-switch', wtDir, 'main'], { cwd: folder, stdio: 'pipe' })

    const chat = services.chat.create({ workspace: folder } as never)
    const moved = await services.worktrees.switch(chat.id, wtDir)
    expect(realpathSync.native(moved.workspace!)).toBe(realpathSync.native(wtDir))
    expect(moved.worktree ?? null).toBeNull()

    const back = await services.worktrees.switch(chat.id, folder)
    expect(realpathSync.native(back.workspace!)).toBe(realpathSync.native(folder))
    expect(existsSync(wtDir)).toBe(true)

    const outside = mkdtempSync(join(tmpdir(), 'cloth-wt-outside-'))
    await expect(services.worktrees.switch(chat.id, outside)).rejects.toThrow(/no longer available/)

    execFileSync('git', ['worktree', 'remove', '--force', wtDir], { cwd: folder, stdio: 'pipe' })
  }, 30_000)
})
