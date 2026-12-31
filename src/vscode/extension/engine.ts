import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import { get } from 'node:http'
import { join } from 'node:path'
import { ENGINE_BUSY, ENGINE_NOTE, type EngineKeys, type EngineNote, type EngineStart } from '@shared/engine'
import { absentSync, jsonOrNull } from '@shared/failures'
import { b64url, REMOTE_VERSION, type PairingPayload } from '@shared/remote'
import { wait } from '@shared/time'

const HOST = '127.0.0.1'
const START_WITHIN = 45_000
const LOG_LIMIT = 1024 * 1024

export const newKeys = (): EngineKeys => ({ link: b64url(randomBytes(32)), data: b64url(randomBytes(32)) })

function answers(note: EngineNote): Promise<boolean> {
  return new Promise((done) => {
    const req = get({ host: HOST, port: note.port, path: '/health', timeout: 2_000 }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (part: string) => (body += part))
      res.on('end', () => done(jsonOrNull<{ id?: string }>(body)?.id === note.id))
      res.on('error', () => done(false))
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => done(false))
  })
}

export class Engine {
  constructor(
    private script: string,
    private dataDir: string,
    private version: string
  ) {}

  async connect(keys: EngineKeys): Promise<PairingPayload> {
    const end = Date.now() + START_WITHIN
    let started: { code: number | null | undefined } | null = null
    while (Date.now() < end) {
      const note = await this.running()
      if (note) return { v: REMOTE_VERSION, id: note.id, k: keys.link, port: note.port, h: [HOST], n: 'VS Code' }
      if (!started) started = this.launch(keys)
      else if (started.code === ENGINE_BUSY) started = null
      else if (started.code !== undefined) throw new Error(`Cloth could not start. ${this.lastWords()}`.trim())
      await wait(started ? 100 : 500)
    }
    throw new Error('Cloth took too long to start')
  }

  private async running(): Promise<EngineNote | null> {
    const text = absentSync(() => readFileSync(join(this.dataDir, ENGINE_NOTE), 'utf8'), '', 'reading where Cloth runs')
    const note = jsonOrNull<EngineNote>(text)
    return note && (await answers(note)) ? note : null
  }

  private get logFile(): string {
    return join(this.dataDir, 'engine.log')
  }

  private launch(keys: EngineKeys): { code: number | null | undefined } {
    mkdirSync(this.dataDir, { recursive: true })
    const full = absentSync(() => statSync(this.logFile).size > LOG_LIMIT, false)
    const log = openSync(this.logFile, full ? 'w' : 'a')
    const state: { code: number | null | undefined } = { code: undefined }
    try {
      const child = spawn(process.execPath, [this.script], { cwd: this.dataDir, detached: true, windowsHide: true, stdio: ['pipe', log, log], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      child.on('error', () => (state.code = null))
      child.on('exit', (code) => (state.code = code))
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(JSON.stringify({ ...keys, dataDir: this.dataDir, version: this.version } satisfies EngineStart))
      child.unref()
    } finally {
      closeSync(log)
    }
    return state
  }

  private lastWords(): string {
    const lines = absentSync(() => readFileSync(this.logFile, 'utf8'), '').trimEnd().split('\n')
    return lines.findLast((l) => /^\[engine\] could not start: |^\w*Error: /.test(l))?.replace(/^\[engine\] could not start: /, '') ?? ''
  }
}
