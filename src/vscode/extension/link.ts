import * as vscode from 'vscode'
import { ENGINE_MAKE_WAY, newerVersion, type EngineKeys } from '@shared/engine'
import { errorMessage, warned } from '@shared/failures'
import { RemoteClient } from '@shared/remote-client'
import { decodePairing, type PairingPayload } from '@shared/remote'
import type { Link } from '../shared/messages'
import { newKeys, type Engine } from './engine'

const CODE = 'cloth.pairing'
const KEYS = 'cloth.engine'
const USE = 'cloth.use'
const OWN = 'own'
const TRIES = 3

export class ClothLink implements vscode.Disposable {
  link: Link = { state: 'none', version: null, own: false, error: null }
  private client: RemoteClient | null = null
  private using: string | null = null
  private failures = 0
  private askedToMakeWay = false
  private changed = new vscode.EventEmitter<Link>()
  private events = new vscode.EventEmitter<{ channel: string; payload: unknown }>()
  readonly onLink = this.changed.event
  readonly onEvent = this.events.event
  private watch: vscode.Disposable

  constructor(
    private secrets: vscode.SecretStorage,
    private engine: Engine,
    private version: string
  ) {
    this.watch = secrets.onDidChange((e) => {
      if (e.key === CODE || e.key === USE) void this.start().catch(warned('reading the saved connection'))
    })
  }

  async start(): Promise<void> {
    const using = (await this.secrets.get(USE)) === OWN ? OWN : ((await this.secrets.get(CODE)) ?? null)
    if (using === this.using) return
    this.open(using)
  }

  async pair(code: string): Promise<void> {
    const text = code.trim()
    decodePairing(text)
    this.open(text)
    await this.secrets.store(CODE, text)
    await this.secrets.delete(USE)
  }

  async useOwn(): Promise<void> {
    this.open(OWN)
    await this.secrets.store(USE, OWN)
  }

  ready(): Promise<void> {
    if (this.link.state === 'online') return Promise.resolve()
    this.retry()
    return new Promise((done, fail) => {
      const watch = this.onLink(({ state, error }) => {
        if (state === 'connecting') return
        watch.dispose()
        if (state === 'online') done()
        else fail(new Error(error ?? 'Cloth didn’t start'))
      })
    })
  }

  async forget(): Promise<void> {
    this.open(null)
    await this.secrets.delete(CODE)
    await this.secrets.delete(USE)
  }

  retry(): void {
    if (this.using !== OWN) return this.client?.nudge()
    if (this.link.state === 'offline') this.open(OWN)
  }

  call(path: string, args: unknown[]): Promise<unknown> {
    const { state, own } = this.link
    if (state === 'none' || state === 'unpaired') return Promise.reject(new Error('Connect to Cloth first'))
    if (!this.client || state === 'offline') {
      this.retry()
      return Promise.reject(new Error(own ? 'Cloth is starting. Try again in a moment.' : 'Cloth isn’t running. Open it, then try again.'))
    }
    return this.client.call(path, args)
  }

  dispose(): void {
    this.watch.dispose()
    this.using = null
    this.client?.close()
    this.changed.dispose()
    this.events.dispose()
  }

  private set(link: Partial<Link>): void {
    this.link = { ...this.link, ...link }
    this.changed.fire(this.link)
  }

  private open(using: string | null): void {
    this.using = using
    this.failures = 0
    this.drop()
    if (!using) return this.set({ state: 'none', version: null, own: false, error: null })
    if (using === OWN) return void this.openOwn()
    this.connect({ ...decodePairing(using), h: ['127.0.0.1'] }, false)
  }

  private drop(): void {
    const old = this.client
    this.client = null
    old?.close()
  }

  private async keys(): Promise<EngineKeys> {
    const saved = await this.secrets.get(KEYS)
    if (saved) return JSON.parse(saved) as EngineKeys
    const keys = newKeys()
    await this.secrets.store(KEYS, JSON.stringify(keys))
    return keys
  }

  private async openOwn(): Promise<void> {
    this.set({ state: 'connecting', own: true, error: null })
    try {
      const pairing = await this.engine.connect(await this.keys())
      if (this.using === OWN && !this.client) this.connect(pairing, true)
    } catch (err) {
      if (this.using === OWN) this.set({ state: 'offline', error: errorMessage(err) })
    }
  }

  private connect(pairing: PairingPayload, own: boolean): void {
    const client = new RemoteClient(pairing, {
      name: vscode.env.appName || 'VS Code',
      platform: 'vscode',
      appVersion: this.version,
      onEvent: (channel, payload) => this.client === client && this.events.fire({ channel, payload }),
      onState: (state, info) => {
        if (this.client !== client) return
        if (own && state === 'unpaired') return this.lockedOut()
        if (own && state === 'offline') return this.startAgain()
        if (own && state === 'online') this.failures = 0
        this.set({ state, version: info.version, own, error: null })
        if (own && state === 'online' && info.version) void this.replaceOlder(info.version).catch(warned('replacing an older Cloth'))
      }
    })
    this.client = client
    client.connect()
  }

  private lockedOut(): void {
    this.drop()
    this.set({ state: 'offline', error: 'Cloth is still running for another window that VS Code no longer shares its password with. Close the other windows, wait a minute, then try again.' })
  }

  private startAgain(): void {
    this.drop()
    if (++this.failures > TRIES) return this.set({ state: 'offline', error: 'Cloth stopped, and could not be started again.' })
    void this.openOwn()
  }

  private async replaceOlder(running: string): Promise<void> {
    if (this.askedToMakeWay || !newerVersion(this.version, running)) return
    this.askedToMakeWay = (await this.client?.call(ENGINE_MAKE_WAY, [])) === true
  }
}
