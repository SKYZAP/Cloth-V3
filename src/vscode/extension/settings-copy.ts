import { decodePairing } from '@shared/remote'
import { RemoteClient } from '@shared/remote-client'
import { ENGINE_ADD_SETTINGS, TAKE_SETTINGS, copyReport, isCopyCode, type AddedSettings, type SettingsCopy } from '@shared/settings-copy'
import type { Prompts } from './models'

export interface CopyLink {
  readonly link: { state: string; own: boolean }
  call(path: string, args: unknown[]): Promise<unknown>
  useOwn(): Promise<void>
  ready(): Promise<void>
}

export function takeSettings(code: string, version: string): Promise<SettingsCopy> {
  const pairing = { ...decodePairing(code), h: ['127.0.0.1'] }
  return new Promise<SettingsCopy>((resolve, reject) => {
    const client = new RemoteClient(pairing, {
      name: 'VS Code',
      platform: 'vscode',
      appVersion: version,
      onEvent: () => {},
      onState: (state) => {
        if (state === 'unpaired') reject(new Error('This code was used already, or it ran out. Click Copy settings in Cloth again.'))
        if (state === 'offline') reject(new Error('The Cloth app didn’t answer. Check that it’s open, then click Copy settings there again.'))
      }
    })
    client.connect()
    client
      .call(TAKE_SETTINGS, [])
      .then((copy) => resolve(copy as SettingsCopy), reject)
      .finally(() => client.close())
  })
}

export class CopyFromApp {
  private asking: AbortController | null = null

  constructor(
    private link: CopyLink,
    private ask: Prompts,
    private version: string
  ) {}

  async fromPanel(): Promise<boolean> {
    this.asking?.abort()
    const asking = (this.asking = new AbortController())
    const code = await this.ask.input({
      title: 'Copy settings from the Cloth app',
      prompt: 'In Cloth, open Settings › Code and click Copy settings. If VS Code doesn’t ask to copy them, paste the code from Cloth here.',
      placeholder: 'cloth://import?d=…',
      secret: true,
      signal: asking.signal
    })
    return !asking.signal.aborted && !!code && this.fromCode(code)
  }

  async fromLink(code: string): Promise<boolean> {
    this.asking?.abort()
    return this.fromCode(code, 'Continue only if you just clicked Copy settings in Cloth.')
  }

  async fromCode(code: string, warning = ''): Promise<boolean> {
    if (!isCopyCode(code)) throw new Error('That code is not for copying settings. In Cloth, open Settings › Code and click Copy settings.')
    const { state, own } = this.link.link
    const leaving = state !== 'none' && !own ? 'VS Code then works without the app, with its own chats.' : ''
    const detail = ['Models, agents and settings with the same name are replaced.', leaving, warning].filter(Boolean).join(' ')
    if ((warning || leaving) && !(await this.ask.choose('Copy settings from the Cloth app?', detail, ['Copy settings']))) return false
    const added = await this.ask.busy('Copying settings from Cloth', async () => {
      const copy = await takeSettings(code, this.version)
      if (!own) await this.link.useOwn()
      await this.link.ready()
      return (await this.link.call(ENGINE_ADD_SETTINGS, [copy])) as AddedSettings
    })
    const { summary, todo } = copyReport(added)
    if (todo) this.ask.warn(`${summary} ${todo}`)
    else this.ask.done(summary)
    return true
  }
}
