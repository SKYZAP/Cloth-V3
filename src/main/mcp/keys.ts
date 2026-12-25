import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AppAccess, McpApp, McpRefusal } from '@shared/types'
import { newId, type Ctx } from '../core/context'

const KEYS = 'mcp.appKeys'
const MOVED = 'mcp.appKeysMoved'
const SAVE_AFTER = 1500

interface StoredApp {
  id: string
  name: string
  can: AppAccess
  createdAt: number
  lastUsedAt: number | null
  calls: number
  hash: string | null
  agent: string | null
}

const EVERYTHING: AppAccess = { read: true, run: true, change: true }
export const NEW_APP_ACCESS: AppAccess = { read: true, run: true, change: false }

const RUNS = new Set(['workflow_run'])
const CHANGES = new Set(['rag_index', 'tool_create', 'skill_create', 'create_agent', 'edit_agent', 'rollback_agent'])

export const needOf = (tool: string): keyof AppAccess => (CHANGES.has(tool) ? 'change' : RUNS.has(tool) ? 'run' : 'read')

export const mayUse = (can: AppAccess, tool: string): boolean => can[needOf(tool)]

const digest = (key: string): Buffer => createHash('sha256').update(key).digest()
const program = (userAgent: string): string => userAgent.split(/[\s/]/)[0].toLowerCase()

export class ConnectedApps {
  private list: StoredApp[]
  private refused: McpRefusal | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private ctx: Ctx, keyWasRequired: boolean) {
    this.list = ctx.kv.get<StoredApp[]>(KEYS, [])
    if (!ctx.kv.get<boolean>(MOVED, false)) this.moveOld(keyWasRequired)
  }

  private moveOld(keyWasRequired: boolean): void {
    const now = Date.now()
    const token = this.ctx.kv.get<string>('mcpToken', '')
    const before = this.ctx.kv.get<{ name: string; ua: string; lastSeen: number; calls: number }[]>('mcpApps', [])
    if (keyWasRequired && token) {
      const lastUsedAt = before.reduce((n, a) => Math.max(n, a.lastSeen), 0) || null
      this.list.push({ id: newId('app_'), name: 'Apps with the old shared key', can: { ...EVERYTHING }, createdAt: now, lastUsedAt, calls: before.reduce((n, a) => n + a.calls, 0), hash: digest(token).toString('hex'), agent: null })
    } else if (!keyWasRequired) {
      for (const a of before) this.list.push({ id: newId('app_'), name: a.name, can: { ...EVERYTHING }, createdAt: now, lastUsedAt: a.lastSeen || null, calls: a.calls, hash: null, agent: program(a.ua) })
    }
    this.save()
    this.ctx.kv.set('mcpToken', '')
    this.ctx.kv.set(MOVED, true)
  }

  all(): McpApp[] {
    return [...this.list].sort((a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt)).map(({ id, name, can, createdAt, lastUsedAt, calls, hash, agent }) => ({ id, name, can, createdAt, lastUsedAt, calls, hasKey: !!hash, withoutKey: agent !== null }))
  }

  lastRefused(): McpRefusal | null {
    return this.refused
  }

  connect(input: { name: string; can?: AppAccess; id?: string }): { id: string; key: string } {
    const key = `cloth_${randomBytes(32).toString('base64url')}`
    const hash = digest(key).toString('hex')
    const known = input.id ? this.list.find((a) => a.id === input.id) : undefined
    if (input.id && !known) throw new Error('That app is no longer connected')
    if (known) known.hash = hash
    const name = input.name.trim().slice(0, 60)
    if (!known && !name) throw new Error('Give the app a name')
    const app = known ?? { id: newId('app_'), name, can: input.can ?? NEW_APP_ACCESS, createdAt: Date.now(), lastUsedAt: null, calls: 0, hash, agent: null }
    if (!known) this.list.push(app)
    this.refused = null
    this.save()
    return { id: app.id, key }
  }

  disconnect(id: string): void {
    this.list = this.list.filter((a) => a.id !== id)
    this.save()
  }

  setAccess(id: string, can: AppAccess): void {
    const app = this.list.find((a) => a.id === id)
    if (!app) throw new Error('That app is no longer connected')
    app.can = { read: !!can.read, run: !!can.run, change: !!can.change }
    this.save()
  }

  admit(authorization: string | undefined, userAgent: string): McpApp | null {
    const key = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1]
    const app = key ? this.byKey(key) : this.byProgram(userAgent)
    if (!app) return null
    if (key && app.agent !== null) {
      app.agent = null
      this.save()
    }
    return this.all().find((a) => a.id === app.id) ?? null
  }

  private byKey(key: string): StoredApp | undefined {
    const given = digest(key)
    let match: StoredApp | undefined
    for (const app of this.list) if (app.hash && timingSafeEqual(given, Buffer.from(app.hash, 'hex'))) match = app
    return match
  }

  private byProgram(userAgent: string): StoredApp | undefined {
    const name = program(userAgent)
    return this.list.find((a) => a.agent !== null && a.agent === name)
  }

  refuse(name: string, withKey: boolean): void {
    this.refused = { name: name.slice(0, 60) || 'An app', at: Date.now(), withKey }
  }

  used(id: string): void {
    const app = this.list.find((a) => a.id === id)
    if (!app) return
    app.lastUsedAt = Date.now()
    app.calls++
    this.timer ??= setTimeout(() => this.save(), SAVE_AFTER)
  }

  save(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.ctx.kv.set(KEYS, this.list)
  }
}
