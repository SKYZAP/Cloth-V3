import './env'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { registerBunOAuthFlows } from '@earendil-works/pi-ai/bun-oauth'
import { registerLazyBedrockProvider } from '@earendil-works/pi-ai/lazy-bedrock-provider'
import { ENGINE_BUSY, ENGINE_MAKE_WAY, ENGINE_NOTE, type EngineNote, type EngineStart } from '@shared/engine'
import { warn, warned } from '@shared/failures'
import { fromB64url } from '@shared/remote'
import { ENGINE_ADD_SETTINGS, type SettingsCopy } from '@shared/settings-copy'
import { createApi } from '../main/api'
import { configLocations } from '../main/core/config-files'
import { newId } from '../main/core/context'
import { renameWhenFree } from '../main/core/rename'
import { makeDispatch } from '../main/dispatch'
import { createServices, type Services } from '../main/services'
import { addSettings } from '../main/settings-copy'
import { stopServices } from '../main/stop'
import { applyNetworkCertificate } from '../main/web/trust'
import { setVersion } from './electron'
import { takeLock } from './lock'
import { RestTimer } from './rest'
import { keySecrets } from './secrets'

const LOOK_EVERY = 5_000
const APP_ONLY = ['lsp', 'look_at_swatch', 'walk_test', 'look_at_mockup', 'automation_create']

async function run(start: EngineStart): Promise<void> {
  const { dataDir, version } = start
  mkdirSync(dataDir, { recursive: true })
  const lock = takeLock(dataDir)
  if (!lock) process.exit(ENGINE_BUSY)
  const noteFile = join(dataDir, ENGINE_NOTE)
  rmSync(noteFile, { force: true })
  setVersion(version)
  registerBunOAuthFlows()
  registerLazyBedrockProvider()

  let live: Services | null = null
  const services = createServices({
    dataDir,
    configDir: join(dataDir, 'config'),
    skillsDir: configLocations({ dataDir, packaged: true }).skillsDir,
    watchConfig: true,
    secrets: keySecrets(fromB64url(start.data)),
    updates: { version },
    leaveOutTools: APP_ONLY,
    emit: (channel, payload) => live?.remote.broadcast(channel, payload)
  })
  live = services
  services.settings.update({ swatchPort: 0 })
  const trust = (path: string) => {
    const error = applyNetworkCertificate(path, dataDir)
    if (error) console.error(`[engine] the network certificate was not applied: ${error}`)
  }
  trust(services.settings.get().webCaCertPath)
  services.settings.onChange((next, prev) => next.webCaCertPath !== prev.webCaCertPath && trust(next.webCaCertPath))

  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    rmSync(noteFile, { force: true })
    await stopServices(services)
    lock.close()
    process.exit(0)
  }

  const dispatch = makeDispatch(createApi(services), services.providers.usage)
  const id = newId('eng_')
  services.remote.attach({
    version,
    own: { id, key: fromB64url(start.link) },
    dispatch: async (path, args) => {
      if (path === ENGINE_ADD_SETTINGS) return addSettings(services, args[0] as SettingsCopy)
      if (path !== ENGINE_MAKE_WAY) return dispatch(path, args)
      if (services.chat.runningIds().length) return false
      setImmediate(() => void stop())
      return true
    }
  })
  const [remote] = await Promise.all([services.remote.restart(), services.swatches.restart()])
  if (!remote.running) throw new Error(remote.error ?? 'The connection server did not start')
  void services.mcpClients.startAll().catch(warned('starting the MCP servers'))

  const note: EngineNote = { id, port: remote.port, pid: process.pid, version }
  writeFileSync(`${noteFile}.new`, JSON.stringify(note))
  renameWhenFree(`${noteFile}.new`, noteFile)
  console.log(`[engine] ${version} ready on port ${note.port}`)

  const rest = new RestTimer()
  setInterval(() => {
    const { approvals, questions } = services.chat.allAttention()
    if (rest.due({ screens: services.remote.screens(), running: services.chat.runningIds(), waiting: [...approvals, ...questions].map((w) => w.sessionId) }, Date.now())) void stop()
  }, LOOK_EVERY)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => void stop())
}

process.on('unhandledRejection', (err) => warn('something in the background', err))
text(process.stdin).then((start) => run(JSON.parse(start) as EngineStart)).catch((err: unknown) => {
  console.error(`[engine] could not start: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
