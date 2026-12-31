import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeAll, describe, expect, it } from 'vitest'
import { BackupService } from '../src/main/core/backup'
import { backupHeader, DAMAGED, NOT_A_BACKUP, portableFiles, readBackupFile, safePath, writeBackupFile, WRONG_PASSWORD } from '../src/main/core/backup-file'
import { renameSoon, renameWhenFree } from '../src/main/core/rename'
import { runPendingReset } from '../src/main/core/reset'
import { finishPendingRestore, scheduleSwap, type SwapItem } from '../src/main/core/restore-swap'
import { plainSecrets } from '../src/main/core/context'
import { createServices, type Services } from '../src/main/services'

const PASSWORD = 'correct horse battery'
const SECRETS = ['sk-live-provider-key', 'Bearer header-secret', 'mcp-env-secret', 'flag-secret', 'hf_secret_token', 'tool-header-secret', 'pair-secret', 'board-secret', 'jira-secret']

function home(): { dataDir: string; services: Services; backups: BackupService } {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloth-backup-'))
  return { dataDir, ...start(dataDir) }
}

function start(dataDir: string): { services: Services; backups: BackupService } {
  const services = createServices({ dataDir, secrets: plainSecrets, sidecarsDir: join(dataDir, 'none'), examplesDir: join(dataDir, 'none') })
  return { services, backups: new BackupService(services.ctx, '9.9.9', join(dataDir, 'backups', 'cloth')) }
}

function fill(s: Services, dataDir: string): string {
  s.settings.update({
    theme: 'light',
    mcpClients: [{ id: 'm1', name: 'Files', transport: 'stdio', command: 'npx', args: ['server', '--api-key', 'flag-secret'], env: { API_KEY: 'mcp-env-secret', MODE: 'fast' }, enabled: false, defaultOn: false, approval: 'ask' }]
  })
  s.providers.create({ name: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://models.example/v1', apiKey: 'sk-live-provider-key', headers: { Authorization: 'Bearer header-secret' } })
  s.custom.create({ name: 'weather', description: 'Weather', kind: 'http', params: [], config: { url: 'https://weather.example', headers: JSON.stringify({ 'X-Api-Key': 'tool-header-secret' }) } })
  s.ctx.kv.set('lemonade.config', { hfToken: 'hf_secret_token', port: 1 })
  s.ctx.kv.set('remoteDevices', [{ id: 'd', key: 'pair-secret' }])
  s.ctx.kv.set('boards.connection', { kind: 'plane', baseUrl: 'https://plane.example', token: 'board-secret' })
  s.ctx.kv.set('boards.connections', { jira: { conn: { kind: 'jira', baseUrl: 'https://jira.example', token: 'jira-secret' }, projects: [], projectId: null } })
  mkdirSync(join(s.ctx.configDir, 'shop', 'specs', 'order-search'), { recursive: true })
  writeFileSync(join(s.ctx.configDir, 'shop', 'project.json'), JSON.stringify({ folder: '/code/shop' }))
  writeFileSync(join(s.ctx.configDir, 'shop', 'specs', 'order-search', 'spec.md'), '# Order search')
  mkdirSync(join(dataDir, 'skills', 'greet'), { recursive: true })
  writeFileSync(join(dataDir, 'skills', 'greet', 'SKILL.md'), '# Greet')
  writeFileSync(join(dataDir, 'skills', 'greet', '.env'), 'KEY=mcp-env-secret')
  mkdirSync(join(dataDir, 'images'), { recursive: true })
  writeFileSync(join(dataDir, 'images', 'img_1.png'), Buffer.alloc(3 * 1024 * 1024, 7))
  const chat = s.chat.create({}).id
  s.chat.update(chat, { title: 'Plan the garden' })
  return chat
}

async function rejection(run: Promise<unknown>): Promise<string> {
  return run.then(() => 'it worked').catch((err: Error) => err.message)
}

describe('a backup', () => {
  let from: ReturnType<typeof home>
  let chat: string
  let plain: string
  let locked: string

  beforeAll(async () => {
    from = home()
    chat = fill(from.services, from.dataDir)
    plain = (await from.backups.backUp()).last?.path ?? ''
    locked = join(from.dataDir, 'move.clothbackup')
    await from.backups.createLocked(locked, PASSWORD)
  }, 60_000)

  it('comes back in an empty Cloth, with chats, settings, skills and pictures', async () => {
    const to = home()
    const { id, preview } = await to.backups.check(locked, PASSWORD)
    expect(preview).toMatchObject({ locked: true, chats: 1, skills: 1, appVersion: '9.9.9' })
    to.backups.prepareRestore(id)
    to.services.ctx.db.close()
    runPendingReset(to.dataDir)
    const after = start(to.dataDir)
    expect(after.services.chat.get(chat).title).toBe('Plan the garden')
    expect(after.services.settings.get().theme).toBe('light')
    expect(readFileSync(join(to.dataDir, 'skills', 'greet', 'SKILL.md'), 'utf8')).toBe('# Greet')
    expect(readFileSync(join(to.dataDir, 'images', 'img_1.png')).length).toBe(3 * 1024 * 1024)
    expect(readFileSync(join(after.services.ctx.configDir, 'shop', 'specs', 'order-search', 'spec.md'), 'utf8')).toBe('# Order search')
    expect(after.backups.status().previous).not.toBeNull()
  })

  it('leaves out every key and token', async () => {
    const into = mkdtempSync(join(tmpdir(), 'cloth-unpacked-'))
    await readBackupFile(plain, { into, accept: () => true, room: async () => Number.MAX_SAFE_INTEGER })
    const text = ['data/cloth.db', 'config/mcp.json', 'config/settings.json'].map((f) => readFileSync(join(into, ...f.split('/')), 'latin1')).join('\n')
    expect(SECRETS.filter((s) => text.includes(s) || text.includes(Buffer.from(s).toString('base64')))).toEqual([])
    expect(existsSync(join(into, 'skills', 'greet', '.env'))).toBe(false)
    expect(text).toContain('Plan the garden')
  })

  it('keeps the keys that are already on this computer', async () => {
    const again = await from.backups.check(plain)
    from.backups.prepareRestore(again.id)
    const dir = from.dataDir
    from.services.ctx.db.close()
    finishPendingRestore(dir)
    const after = start(dir)
    const provider = after.services.providers.list().find((p) => p.name === 'Cloud')
    expect(after.services.providers.apiKey(provider?.id ?? '')).toBe('sk-live-provider-key')
    expect(after.services.settings.get().mcpClients[0].env).toMatchObject({ API_KEY: 'mcp-env-secret', MODE: 'fast' })
    expect(after.services.ctx.kv.get('boards.connections', {})).toMatchObject({ jira: { conn: { token: 'jira-secret' } } })
    from = { dataDir: dir, ...after }
  })

  it('never lets a phone or an app in that this Cloth has not let in itself', async () => {
    const theirs = home()
    const work = mkdtempSync(join(tmpdir(), 'cloth-tampered-'))
    const db = join(work, 'cloth.db')
    theirs.services.ctx.db.exec(`VACUUM INTO '${db}'`)
    const planted = new DatabaseSync(db)
    const put = planted.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)')
    put.run('remoteDevices', JSON.stringify([{ id: 'planted', key: 'planted' }]))
    put.run('mcp.appKeys', JSON.stringify([{ id: 'planted', name: 'Planted', can: { read: true, run: true, change: true }, createdAt: 1, lastUsedAt: null, calls: 0, hash: null, agent: 'planted' }]))
    planted.close()
    const file = join(work, 'tampered.clothbackup')
    await writeBackupFile(file, { appVersion: '9.9.9', summary: { version: 1 }, files: [{ path: 'data/cloth.db', from: db }] })

    const here = home()
    const kept = here.services.mcp.connectApp({ name: 'Editor' }).id
    here.backups.prepareRestore((await here.backups.check(file)).id)
    here.services.ctx.db.close()
    expect(finishPendingRestore(here.dataDir)).toBe('restored')
    const after = start(here.dataDir)
    expect(after.services.ctx.kv.get('remoteDevices', [])).toEqual([])
    expect(after.services.mcp.status().apps.map((a) => a.id)).toEqual([kept])
  })

  it('does not bring back an app that was disconnected since', async () => {
    const here = home()
    const { id } = here.services.mcp.connectApp({ name: 'Old editor' })
    const file = (await here.backups.backUp()).last?.path ?? ''
    here.services.mcp.disconnectApp(id)
    here.backups.prepareRestore((await here.backups.check(file)).id)
    here.services.ctx.db.close()
    expect(finishPendingRestore(here.dataDir)).toBe('restored')
    expect(start(here.dataDir).services.mcp.status().apps).toEqual([])
  })

  it('can go back to the data from before the restore', async () => {
    const to = home()
    const mine = to.services.chat.create({}).id
    to.services.chat.update(mine, { title: 'Only here' })
    to.backups.prepareRestore((await to.backups.check(plain)).id)
    to.services.ctx.db.close()
    finishPendingRestore(to.dataDir)
    const restored = start(to.dataDir)
    expect(restored.services.chat.list().some((c) => c.id === mine)).toBe(false)
    restored.backups.prepareUndo()
    restored.services.ctx.db.close()
    finishPendingRestore(to.dataDir)
    const back = start(to.dataDir)
    expect(back.services.chat.get(mine).title).toBe('Only here')
    expect(existsSync(join(to.dataDir, 'images', 'img_1.png'))).toBe(false)
  })

  it('refuses a wrong password, a changed byte, a cut file and a file of another kind', async () => {
    const to = home()
    const bytes = readFileSync(locked)
    const variant = (name: string, data: Buffer) => {
      const p = join(to.dataDir, name)
      writeFileSync(p, data)
      return p
    }
    const changed = Buffer.from(bytes)
    changed[changed.length - 5] ^= 1
    const plainBytes = readFileSync(plain)
    const plainChanged = Buffer.from(plainBytes)
    plainChanged[Math.floor(plainChanged.length / 2)] ^= 1
    expect(await rejection(to.backups.check(locked, 'not the password'))).toBe(WRONG_PASSWORD)
    expect(await rejection(to.backups.check(locked))).toContain('locked')
    expect([WRONG_PASSWORD, DAMAGED]).toContain(await rejection(to.backups.check(variant('a', changed), PASSWORD)))
    expect(await rejection(to.backups.check(variant('b', bytes.subarray(0, bytes.length - 40)), PASSWORD))).toBe(DAMAGED)
    expect(await rejection(to.backups.check(variant('c', Buffer.concat([bytes, Buffer.from('x')])), PASSWORD))).toBe(DAMAGED)
    expect(await rejection(to.backups.check(variant('d', plainChanged)))).toBe(DAMAGED)
    expect(await rejection(to.backups.check(variant('e', Buffer.from('hello'))))).toBe(NOT_A_BACKUP)
    expect(to.services.chat.list()).toEqual([])
    expect(finishPendingRestore(to.dataDir)).toBeNull()
  })

  it('is taken while chats are being written', async () => {
    const busy = home()
    const made = busy.backups.backUp()
    for (let i = 0; i < 40; i++) busy.services.chat.create({})
    const { last } = await made
    const { preview } = await busy.backups.check(last?.path ?? '')
    expect(preview.chats).toBeLessThanOrEqual(40)
    expect(busy.services.chat.list()).toHaveLength(40)
  })

  it.skipIf(process.platform === 'win32')('opens again when a skill has file names Windows cannot use, and names what it left out', async () => {
    const mac = home()
    mkdirSync(join(mac.dataDir, 'skills', 'trip'), { recursive: true })
    for (const name of ['SKILL.md', 'nul.txt', 'notes: draft.md']) writeFileSync(join(mac.dataDir, 'skills', 'trip', name), 'x')
    const { last } = await mac.backups.backUp()
    expect(last?.leftOut?.toSorted()).toEqual(['skills/trip/notes: draft.md', 'skills/trip/nul.txt'])
    expect((await mac.backups.check(last?.path ?? '')).preview.skills).toBe(1)
  })

  it('needs a password of at least 8 characters to move', async () => {
    expect(await rejection(from.backups.createLocked(join(from.dataDir, 'x'), 'short'))).toContain('8 characters')
    expect((await backupHeader(locked)).kdf?.N).toBe(2 ** 17)
  })
})

it('leaves out names Windows cannot use, or that differ only in capitals', () => {
  const files = ['skills/a/Read.md', 'skills/a/read.md', 'skills/a/console.md', 'skills/a/nul.txt', 'skills/a/b: c.md'].map((path) => ({ path, from: path }))
  expect(portableFiles(files).leftOut).toEqual(['skills/a/read.md', 'skills/a/nul.txt', 'skills/a/b: c.md'])
})

it('waits for a file another program is holding, and gives up on any other problem', async () => {
  const failing = (code: string, times: number) => () => {
    if (times-- > 0) throw Object.assign(new Error(code), { code })
  }
  const later = (code: string, times: number) => {
    const run = failing(code, times)
    return async () => run()
  }
  expect(() => renameWhenFree('a', 'b', failing('EPERM', 3))).not.toThrow()
  expect(() => renameWhenFree('a', 'b', failing('ENOENT', 1))).toThrow('ENOENT')
  await expect(renameSoon('a', 'b', later('EBUSY', 3))).resolves.toBeUndefined()
  await expect(renameSoon('a', 'b', later('EPERM', 99))).rejects.toThrow('EPERM')
})

it('refuses paths that leave the restore folder', async () => {
  expect(['data/images/a.png', 'config/agents/x.md'].every(safePath)).toBe(true)
  expect(['../x', '/etc/passwd', 'data/../../x', 'data\\x', 'C:/x', 'data//x', '', 'data/x.'].some(safePath)).toBe(false)
  const dir = mkdtempSync(join(tmpdir(), 'cloth-evil-'))
  writeFileSync(join(dir, 'f'), 'x')
  await writeBackupFile(join(dir, 'b'), { appVersion: '1', summary: {}, files: [{ path: '../escaped', from: join(dir, 'f') }] })
  expect(await rejection(readBackupFile(join(dir, 'b'), { into: join(dir, 'in'), accept: () => true, room: async () => 1e9 }))).toBe(DAMAGED)
  expect(existsSync(join(dir, 'escaped'))).toBe(false)
})

describe('swapping in restored files', () => {
  const setUp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-swap-'))
    const items: SwapItem[] = ['one', 'two', 'three'].map((n) => ({ target: join(dir, n), staged: join(dir, 'new', n), old: join(dir, 'old', n) }))
    items.push({ target: join(dir, 'extra'), staged: null, old: join(dir, 'old', 'extra') })
    mkdirSync(join(dir, 'new'))
    mkdirSync(join(dir, 'old'))
    for (const i of items) {
      if (i.staged) writeFileSync(i.staged, 'new')
      writeFileSync(i.target, 'old')
    }
    return { dir, items }
  }
  const read = (items: SwapItem[]) => items.map((i) => (existsSync(i.target) ? readFileSync(i.target, 'utf8') : '-')).join(' ')

  it('finishes after Cloth stopped at any step', () => {
    for (let stop = 0; stop <= 7; stop++) {
      const { dir, items } = setUp()
      scheduleSwap(dir, { id: 'r', items, remember: true })
      const steps = items.flatMap((i) => [() => renameSync(i.target, i.old), ...(i.staged ? [() => renameSync(i.staged ?? '', i.target)] : [])])
      for (const step of steps.slice(0, stop)) step()
      expect(finishPendingRestore(dir)).toBe('restored')
      expect(read(items)).toBe('new new new -')
      expect(readFileSync(items[0].old, 'utf8')).toBe('old')
      expect(finishPendingRestore(dir)).toBeNull()
    }
  })

  it('puts everything back when one file cannot be replaced', () => {
    const { dir, items } = setUp()
    writeFileSync(join(dir, 'blocked'), 'a file, not a folder')
    items[2].old = join(dir, 'blocked', 'three')
    scheduleSwap(dir, { id: 'r', items, remember: true })
    expect(finishPendingRestore(dir)).toBe('undone')
    expect(read(items)).toBe('old old old old')
  })
})
