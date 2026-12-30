import type { Act, FromPanel, ToPanel } from '../../shared/messages'

interface VsCodeApi {
  postMessage(m: FromPanel): void
  getState(): unknown
  setState(state: unknown): void
}

declare const acquireVsCodeApi: () => VsCodeApi

export interface Kept {
  chatId: string | null
  draft: string
}

type Pending = { resolve(v: unknown): void; reject(e: Error): void }
type Pushed = Exclude<ToPanel, { t: 'result' } | { t: 'event' }>

const vscode = acquireVsCodeApi()
const pending = new Map<number, Pending>()
const events = new Set<(channel: string, payload: unknown) => void>()
const pushes = new Set<(m: Pushed) => void>()
let seq = 0

const request = (m: { t: 'call'; path: string; args: unknown[] } | { t: 'act'; act: Act }) =>
  new Promise<unknown>((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    vscode.postMessage({ ...m, id })
  })

window.addEventListener('message', (e: MessageEvent<ToPanel>) => {
  const m = e.data
  if (m.t === 'result') {
    const p = pending.get(m.id)
    pending.delete(m.id)
    if (m.ok) p?.resolve(m.value)
    else p?.reject(new Error(m.error))
  } else if (m.t === 'event') events.forEach((h) => h(m.channel, m.payload))
  else pushes.forEach((h) => h(m))
})

window.cloth = {
  platform: 'vscode',
  invoke: (path, args) =>
    request({ t: 'call', path, args }).then(
      (value) => ({ ok: true, value }),
      (err: Error) => ({ ok: false, error: err.message })
    ),
  onEvent: (listener) => {
    events.add(listener)
    return () => events.delete(listener)
  }
}

export const act = <T = void>(what: Act): Promise<T> => request({ t: 'act', act: what }) as Promise<T>

export function onPush(handler: (m: Pushed) => void): void {
  pushes.add(handler)
}

export const ready = () => vscode.postMessage({ t: 'ready' })

export function kept(): Kept {
  const k = vscode.getState() as Partial<Kept> | undefined
  return { chatId: k?.chatId ?? null, draft: k?.draft ?? '' }
}

export const keep = (k: Kept) => vscode.setState(k)
