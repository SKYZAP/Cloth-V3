import * as vscode from 'vscode'
import { RemoteClient } from '@shared/remote-client'
import { decodePairing, type PairingPayload } from '@shared/remote'
import { warned } from '@shared/failures'
import type { Link } from '../shared/messages'

const SECRET = 'cloth.pairing'

export class ClothLink implements vscode.Disposable {
  link: Link = { state: 'none', version: null }
  private client: RemoteClient | null = null
  private code: string | null = null
  private changed = new vscode.EventEmitter<Link>()
  private events = new vscode.EventEmitter<{ channel: string; payload: unknown }>()
  readonly onLink = this.changed.event
  readonly onEvent = this.events.event
  private watch: vscode.Disposable

  constructor(
    private secrets: vscode.SecretStorage,
    private version: string
  ) {
    this.watch = secrets.onDidChange((e) => {
      if (e.key === SECRET) void this.start().catch(warned('reading the saved connection'))
    })
  }

  async start(): Promise<void> {
    const code = (await this.secrets.get(SECRET)) ?? null
    if (code === this.code && (this.client || !code)) return
    this.open(code)
  }

  async pair(code: string): Promise<void> {
    const text = code.trim()
    decodePairing(text)
    this.open(text)
    await this.secrets.store(SECRET, text)
  }

  async forget(): Promise<void> {
    this.open(null)
    await this.secrets.delete(SECRET)
  }

  retry(): void {
    this.client?.nudge()
  }

  call(path: string, args: unknown[]): Promise<unknown> {
    if (!this.client || this.link.state === 'none' || this.link.state === 'unpaired') return Promise.reject(new Error('Connect to Cloth first'))
    if (this.link.state === 'offline') {
      this.client.nudge()
      return Promise.reject(new Error('Cloth isn’t running. Open it, then try again.'))
    }
    return this.client.call(path, args)
  }

  dispose(): void {
    this.watch.dispose()
    this.client?.close()
    this.changed.dispose()
    this.events.dispose()
  }

  private set(link: Link): void {
    this.link = link
    this.changed.fire(link)
  }

  private open(code: string | null): void {
    const old = this.client
    this.client = null
    this.code = code
    old?.close()
    if (!code) return this.set({ state: 'none', version: null })
    const pairing: PairingPayload = { ...decodePairing(code), h: ['127.0.0.1'] }
    const client = new RemoteClient(pairing, {
      name: vscode.env.appName || 'VS Code',
      platform: 'vscode',
      appVersion: this.version,
      onEvent: (channel, payload) => this.client === client && this.events.fire({ channel, payload }),
      onState: (state, info) => {
        if (this.client !== client) return
        this.set({ state, version: info.version })
      }
    })
    this.client = client
    client.connect()
  }
}
