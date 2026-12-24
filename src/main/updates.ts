import type { Ctx } from './core/context'
import { errorMessage } from './core/context'
import type { UpdateStatus } from '@shared/types'

export const UPDATE_REPO = { owner: 'SKYZAP', repo: 'Cloth-V3' } as const
const REPO = `${UPDATE_REPO.owner}/${UPDATE_REPO.repo}`
const CHECKED_KV = 'updates.checkedAt'
const RECHECK_MS = 20 * 60 * 60 * 1000

export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  setFeedURL(options: { provider: 'github'; owner: string; repo: string } | { provider: 'generic'; url: string }): void
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean; updateInfo: { version: string; files?: { size?: number }[] } } | null>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: 'download-progress', listener: (p: { transferred: number; total: number }) => void): unknown
}

export interface UpdateDeps {
  version: string
  updater: Updater | null
  fetch: typeof fetch
  channelFile?: string
}

export const channelFileFor = (platform: string): string => (platform === 'darwin' ? 'latest-mac.yml' : platform === 'linux' ? 'latest-linux.yml' : 'latest.yml')

export class UpdateService {
  private status: UpdateStatus

  constructor(
    private ctx: Ctx,
    private deps: UpdateDeps
  ) {
    this.status = { state: 'idle', current: deps.version, supported: !!deps.updater, checkedAt: ctx.kv.get<number | undefined>(CHECKED_KV, undefined) }
    if (deps.updater) {
      deps.updater.autoDownload = false
      deps.updater.autoInstallOnAppQuit = true
      deps.updater.on('download-progress', (p) => this.set({ progress: { transferred: p.transferred, total: p.total } }))
    }
  }

  get(): UpdateStatus {
    return this.status
  }

  async check(): Promise<UpdateStatus> {
    const { updater } = this.deps
    if (!updater) return this.status
    if (this.status.state === 'checking' || this.status.state === 'downloading' || this.status.state === 'ready') return this.status
    this.set({ state: 'checking', error: undefined })
    try {
      updater.setFeedURL({ provider: 'github', owner: UPDATE_REPO.owner, repo: UPDATE_REPO.repo })
      this.ctx.sent?.record({ to: 'https://github.com', kind: 'cloth', what: 'A check for a new version', why: 'Updates' })
      let res: Awaited<ReturnType<Updater['checkForUpdates']>>
      try {
        res = await updater.checkForUpdates()
      } catch (err) {
        if (!missingChannelFile(err)) throw err
        const url = await this.fallbackFeed()
        if (!url) throw err
        updater.setFeedURL({ provider: 'generic', url })
        res = await updater.checkForUpdates()
      }
      const checkedAt = Date.now()
      this.ctx.kv.set(CHECKED_KV, checkedAt)
      const info = res?.updateInfo
      const newer = !!info && (res?.isUpdateAvailable ?? isNewer(info.version, this.deps.version))
      if (!newer) return this.set({ state: 'none', checkedAt, version: undefined, size: undefined })
      const size = info.files?.reduce((n, f) => n + (f.size ?? 0), 0) || undefined
      const found = this.set({ state: 'available', checkedAt, version: info.version, size })
      void this.download()
      return found
    } catch (err) {
      return this.set({ state: 'error', error: updateError(err) })
    }
  }

  private async fallbackFeed(): Promise<string | null> {
    const file = this.deps.channelFile ?? channelFileFor(process.platform)
    try {
      const res = await this.deps.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'Cloth' },
        signal: AbortSignal.timeout(15_000)
      })
      if (!res.ok) return null
      const releases = (await res.json()) as { tag_name: string; draft: boolean; prerelease: boolean; assets?: { name: string }[] }[]
      const usable = releases.find((r) => !r.draft && !r.prerelease && r.assets?.some((a) => a.name === file))
      return usable ? `https://github.com/${REPO}/releases/download/${encodeURIComponent(usable.tag_name)}` : null
    } catch {
      return null
    }
  }

  async download(): Promise<UpdateStatus> {
    const { updater } = this.deps
    if (!updater || this.status.state !== 'available') return this.status
    this.set({ state: 'downloading', progress: { transferred: 0, total: this.status.size ?? 0 } })
    try {
      this.ctx.sent?.record({ to: 'https://github.com', kind: 'cloth', what: 'A download request', why: 'Updates' })
      await updater.downloadUpdate()
      return this.set({ state: 'ready', progress: undefined })
    } catch (err) {
      return this.set({ state: 'available', progress: undefined, error: updateError(err) })
    }
  }

  install(): void {
    if (this.status.state === 'ready') this.deps.updater?.quitAndInstall(true, true)
  }

  async checkIfDue(now = Date.now()): Promise<void> {
    if (!this.deps.updater) return
    if (this.status.checkedAt && now - this.status.checkedAt < RECHECK_MS) return
    await this.check()
  }

  private set(patch: Partial<UpdateStatus>): UpdateStatus {
    this.status = { ...this.status, ...patch }
    this.ctx.emit('updates', this.status)
    return this.status
  }
}

export function isNewer(candidate: string, current: string): boolean {
  const parts = (v: string) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0)
  const [a, b] = [parts(candidate), parts(current)]
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export function missingChannelFile(err: unknown): boolean {
  const e = err as { code?: string }
  return e?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || /latest(-mac|-linux)?\.yml/i.test(errorMessage(err))
}

export function updateError(err: unknown): string {
  const e = err as { code?: string; statusCode?: number }
  const msg = errorMessage(err)
  if (e?.code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' || /no published versions/i.test(msg)) return `${REPO} has no published releases yet.`
  if (e?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || /latest\.yml/i.test(msg)) return 'The newest release has no latest.yml. Publish it with npm run release.'
  if (e?.statusCode === 403 || /\b403\b/.test(msg)) return 'GitHub is limiting requests from this network. Try again in an hour.'
  if (e?.statusCode === 404 || /\b404\b/.test(msg)) return `Couldn’t find ${REPO}’s releases.`
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR_/i.test(msg)) return 'Couldn’t reach GitHub. Check the connection and try again.'
  return msg.split('\n')[0]
}
