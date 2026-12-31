export const ENGINE_NOTE = 'engine.json'
export const ENGINE_BUSY = 3

export interface EngineKeys {
  link: string
  data: string
}

export interface EngineStart extends EngineKeys {
  dataDir: string
  version: string
}

export interface EngineNote {
  id: string
  port: number
  pid: number
  version: string
}

export const ENGINE_MAKE_WAY = 'engine.makeWay'

export function newerVersion(a: string, b: string): boolean {
  const split = (v: string) => {
    const [main, test] = v.split(/-(.*)/)
    return { main, test: test ?? null }
  }
  const [x, y] = [split(a), split(b)]
  const by = (p: string, q: string) => p.localeCompare(q, 'en', { numeric: true })
  if (x.main !== y.main) return by(x.main, y.main) > 0
  if (x.test === null || y.test === null) return x.test === null && y.test !== null
  return by(x.test, y.test) > 0
}
