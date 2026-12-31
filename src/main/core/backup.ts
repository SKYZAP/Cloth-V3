import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, stat, statfs } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { backup as copyDatabase, DatabaseSync } from 'node:sqlite'
import type { BackupPreview, BackupStatus } from '@shared/types'
import { jsonOrNull, warnedSync } from '@shared/failures'
import { backupHeader, DAMAGED, filesUnder, portableFiles, readBackupFile, writeBackupFile, type PackedFile } from './backup-file'
import { keepKeysOfThisComputer, removeFileSecrets, removeSecrets } from './backup-secrets'
import { stripJsonComments } from './config-files'
import { isSpecProject } from '../agent/specs'
import { newId, type Ctx } from './context'
import { LATEST_VERSION } from './db'
import { previousData, RESTORE_DIR, scheduleSwap, takeRestoreFailure, type SwapItem } from './restore-swap'

export const BACKUP_EXTENSION = 'clothbackup'
export const MIN_PASSWORD = 8
const DB_FILE = 'cloth.db'
const DATA_DIRS = ['images', 'swatches', 'automations']
const CONFIG_FILES = ['settings.json', 'mcp.json']
const CONFIG_DIRS = ['agents', 'rules', 'plans']
const specProjects = (configDir: string): string[] => foldersIn(configDir).filter((n) => !CONFIG_DIRS.includes(n) && isSpecProject(join(configDir, n)))
const specFile = (first: string, rest: string[]) => !!first && !first.startsWith('.') && (rest[0] === 'specs' ? rest.length > 1 : rest.length === 1 && rest[0] === 'project.json')
const LAST_KV = 'backup.last'
const SPARE_BYTES = 200 * 1024 * 1024

type Counts = Omit<BackupPreview, 'path' | 'createdAt' | 'appVersion' | 'locked' | 'bytes'>

interface Written {
  bytes: number
  leftOut: string[]
}

interface Opened {
  dir: string
  preview: BackupPreview
}

const skipInSkills = (rel: string) => rel.split('/').some((part) => part === 'node_modules' || part === '.git' || part === '.env' || part.startsWith('.env.') || part.startsWith('.cloth-'))

const accepted = (path: string): boolean => {
  const [root, first, ...rest] = path.split('/')
  if (root === 'data') return first === DB_FILE ? !rest.length : DATA_DIRS.includes(first) && rest.length > 0
  if (root === 'config') return CONFIG_FILES.includes(first) ? !rest.length : CONFIG_DIRS.includes(first) ? rest.length > 0 : specFile(first, rest)
  return root === 'skills' && rest.length > 0
}

function countIn(db: DatabaseSync, table: string, where = ''): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number }).n
}

function counts(file: string, agents: number, skills: number): Counts {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return { chats: countIn(db, 'sessions'), projects: countIn(db, 'projects'), memories: countIn(db, 'memories'), automations: countIn(db, 'workflows'), agents, skills }
  } finally {
    db.close()
  }
}

const foldersIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [e.name] : [])) : [])
const agentsIn = (configDir: string): number => (existsSync(join(configDir, 'agents')) ? readdirSync(join(configDir, 'agents')).filter((n) => n.endsWith('.md')).length : 0)

export class BackupService {
  private open = new Map<string, Opened>()
  private busy = false
  readonly failure: string | null

  constructor(
    private ctx: Ctx,
    private appVersion: string,
    private folder: string
  ) {
    this.failure = warnedSync(() => takeRestoreFailure(ctx.dataDir), 'reading the restore result', null)
    this.prune()
  }

  status(): BackupStatus {
    const last = this.ctx.kv.get<BackupStatus['last']>(LAST_KV, null)
    const previous = previousData(this.ctx.dataDir)
    return { folder: this.folder, last: last && existsSync(last.path) ? last : null, previous: previous ? { at: previous.at } : null, failure: this.failure }
  }

  async backUp(): Promise<BackupStatus> {
    const now = new Date()
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`
    const path = join(this.folder, `Cloth ${stamp}.${BACKUP_EXTENSION}`)
    const made = await this.write(path)
    this.ctx.kv.set(LAST_KV, { path, at: now.getTime(), ...made })
    return this.status()
  }

  async createLocked(path: string, password: string): Promise<{ path: string } & Written> {
    if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`)
    return { path, ...(await this.write(path, password)) }
  }

  async isLocked(path: string): Promise<boolean> {
    return (await backupHeader(path)).locked
  }

  async check(path: string, password?: string): Promise<{ id: string; preview: BackupPreview }> {
    return this.alone(async () => {
      this.discardOpened()
      const id = newId('r_')
      const dir = join(this.ctx.dataDir, RESTORE_DIR, id, 'new')
      await mkdir(dir, { recursive: true })
      try {
        const room = async () => {
          const disk = await statfs(dir)
          return Math.max(0, disk.bavail * disk.bsize - SPARE_BYTES)
        }
        const { header } = await readBackupFile(path, { password, into: dir, accept: accepted, room })
        const found = this.verify(dir)
        const preview: BackupPreview = { path, createdAt: header.createdAt, appVersion: header.appVersion, locked: header.locked, bytes: (await stat(path)).size, ...found }
        this.open.set(id, { dir, preview })
        return { id, preview }
      } catch (err) {
        await rm(join(this.ctx.dataDir, RESTORE_DIR, id), { recursive: true, force: true })
        throw err
      }
    })
  }

  cancel(id: string): void {
    if (!this.open.delete(id)) return
    rmSync(join(this.ctx.dataDir, RESTORE_DIR, id), { recursive: true, force: true })
  }

  prepareRestore(id: string): void {
    const opened = this.open.get(id)
    if (!opened) throw new Error('Open the backup file again.')
    const { dir } = opened
    const parse = (file: string): unknown => (existsSync(file) ? jsonOrNull(stripJsonComments(readFileSync(file, 'utf8'))) : null)
    keepKeysOfThisComputer(this.ctx.db, join(dir, 'data', DB_FILE), { current: parse(join(this.ctx.configDir, 'mcp.json')), staged: parse(join(dir, 'config', 'mcp.json')) })
    const old = join(this.ctx.dataDir, RESTORE_DIR, id, 'old')
    const item = (root: 'data' | 'config' | 'skills', base: string, name: string): SwapItem => {
      const staged = join(dir, root, name)
      return { target: join(base, name), staged: existsSync(staged) ? staged : null, old: join(old, root, name) }
    }
    scheduleSwap(this.ctx.dataDir, {
      id,
      remember: true,
      items: [
        ...[DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`, ...DATA_DIRS].map((n) => item('data', this.ctx.dataDir, n)),
        ...[...CONFIG_FILES, ...CONFIG_DIRS].map((n) => item('config', this.ctx.configDir, n)),
        ...specProjects(join(dir, 'config')).map((n) => item('config', this.ctx.configDir, n)),
        ...foldersIn(join(dir, 'skills')).map((n) => item('skills', this.ctx.skillsDir, n))
      ]
    })
  }

  prepareUndo(): void {
    const previous = previousData(this.ctx.dataDir)
    if (!previous) throw new Error('There is no earlier data to go back to.')
    const id = newId('r_')
    scheduleSwap(this.ctx.dataDir, {
      id,
      remember: true,
      items: previous.items.map((i, n) => ({ target: i.target, staged: existsSync(i.old) ? i.old : null, old: join(this.ctx.dataDir, RESTORE_DIR, id, 'old', String(n), basename(i.target)) }))
    })
  }

  private async write(path: string, password?: string): Promise<Written> {
    return this.alone(async () => {
      const root = join(this.ctx.dataDir, RESTORE_DIR)
      mkdirSync(root, { recursive: true })
      const work = await mkdtemp(join(root, 'making-'))
      try {
        const db = join(work, DB_FILE)
        await copyDatabase(this.ctx.db, db)
        removeSecrets(db)
        const files: PackedFile[] = [{ path: `data/${DB_FILE}`, from: db }]
        for (const d of DATA_DIRS) files.push(...(await filesUnder(join(this.ctx.dataDir, d), `data/${d}`)))
        for (const name of CONFIG_FILES) {
          if (!existsSync(join(this.ctx.configDir, name))) continue
          await copyFile(join(this.ctx.configDir, name), join(work, name))
          removeFileSecrets(join(work, name))
          files.push({ path: `config/${name}`, from: join(work, name) })
        }
        for (const d of CONFIG_DIRS) files.push(...(await filesUnder(join(this.ctx.configDir, d), `config/${d}`)))
        for (const d of specProjects(this.ctx.configDir)) files.push(...(await filesUnder(join(this.ctx.configDir, d), `config/${d}`)).filter((f) => accepted(f.path)))
        const skills = await filesUnder(this.ctx.skillsDir, 'skills', skipInSkills)
        files.push(...skills.filter((f) => accepted(f.path)))
        const portable = portableFiles(files)
        const bytes = await writeBackupFile(path, { password, appVersion: this.appVersion, summary: { version: 1 }, files: portable.files })
        return { bytes, leftOut: portable.leftOut }
      } finally {
        await rm(work, { recursive: true, force: true })
      }
    })
  }

  private verify(dir: string): Counts {
    const file = join(dir, 'data', DB_FILE)
    if (!existsSync(file)) throw new Error(DAMAGED)
    const db = new DatabaseSync(file)
    try {
      const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      if (version > LATEST_VERSION) throw new Error('This backup was made by a newer Cloth. Update Cloth, then try again.')
      const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
      if (version < 1 || check.integrity_check !== 'ok') throw new Error(DAMAGED)
    } finally {
      db.close()
    }
    for (const name of CONFIG_FILES) {
      const config = join(dir, 'config', name)
      if (existsSync(config) && !jsonOrNull(readFileSync(config, 'utf8'))) throw new Error(DAMAGED)
    }
    return counts(file, agentsIn(join(dir, 'config')), foldersIn(join(dir, 'skills')).length)
  }

  private async alone<T>(run: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Cloth is already working on a backup. Wait for it to finish.')
    this.busy = true
    try {
      return await run()
    } finally {
      this.busy = false
    }
  }

  private discardOpened(): void {
    for (const id of [...this.open.keys()]) this.cancel(id)
  }

  private prune(): void {
    const root = join(this.ctx.dataDir, RESTORE_DIR)
    if (!existsSync(root)) return
    const keep = previousData(this.ctx.dataDir)?.id
    for (const name of foldersIn(root)) if (name !== keep) rmSync(join(root, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
