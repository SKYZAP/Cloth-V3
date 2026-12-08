import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
    // Work in the worktree doesn't touch the folder until it's merged.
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
    // Committed on the branch: a new file, and a file removed.
    writeFileSync(join(ws, 'new.txt'), 'n\n')
    g('rm', '-q', 'gone.txt')
    g('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qam', 'work')
    g('add', 'new.txt')
    g('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qm', 'add new')
    // Not committed yet: a change to a tracked file, and a new file.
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

  it('worktrees.auto_whenAChatCanChangeFilesInARepository_shouldMoveItOntoABranchOfItsOwn', async () => {
    const { services } = makeServices()
    const folder = repo()
    const chat = services.chat.create({ workspace: folder, permissions: 'manual' } as never)
    await services.worktrees.auto(chat.id)
    const s = services.chat.get(chat.id)
    expect(s.worktree).toMatchObject({ base: 'main', origin: folder })
    expect(s.workspace).not.toBe(folder)
    // Already on its own branch: running again keeps it there.
    await services.worktrees.auto(chat.id)
    expect(services.chat.get(chat.id).worktree?.branch).toBe(s.worktree!.branch)
    await services.worktrees.finish(chat.id, 'discard')
  }, 30_000)

  it('worktrees.auto_whenTheChatOnlyReadsOrTheFolderIsNotARepository_shouldLeaveItInItsFolder', async () => {
    const { services } = makeServices()
    const planning = services.chat.create({ workspace: repo(), permissions: 'plan' } as never)
    await services.worktrees.auto(planning.id)
    expect(services.chat.get(planning.id).worktree ?? null).toBeNull()
    const plain = mkdtempSync(join(tmpdir(), 'cloth-plain-'))
    const writing = services.chat.create({ workspace: plain, permissions: 'manual' } as never)
    await services.worktrees.auto(writing.id)
    expect(services.chat.get(writing.id).workspace).toBe(plain)
    expect(services.chat.get(writing.id).worktree ?? null).toBeNull()
    // Changes not committed yet wouldn't be in a worktree, so the chat keeps working where they are.
    const busy = repo()
    writeFileSync(join(busy, 'a.txt'), 'edited\n')
    const editing = services.chat.create({ workspace: busy, permissions: 'auto' } as never)
    await services.worktrees.auto(editing.id)
    expect(services.chat.get(editing.id).workspace).toBe(busy)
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
})
