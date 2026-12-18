import type { TerminalEvent, TerminalInfo } from './types'

export function withTerminal(list: TerminalInfo[] | null, sessionId: string, t: TerminalInfo): TerminalInfo[] | null {
  if (t.sessionId !== sessionId || list?.some((x) => x.id === t.id)) return list
  return [...(list ?? []), t]
}

export function terminalsAfter(list: TerminalInfo[] | null, sessionId: string, e: TerminalEvent): TerminalInfo[] | null {
  if (!list) return list
  if (e.type === 'opened') return withTerminal(list, sessionId, e.terminal)
  if (e.type === 'closed') return e.sessionId === sessionId && list.some((t) => t.id === e.id) ? list.filter((t) => t.id !== e.id) : list
  if (e.type === 'exit') return list.some((t) => t.id === e.id) ? list.map((t) => (t.id === e.id ? { ...t, running: false, exitCode: e.code } : t)) : list
  return list
}

export function autoStart(decided: boolean, visible: boolean, list: readonly TerminalInfo[] | null): { decided: boolean; start: boolean } {
  if (decided || !visible || !list) return { decided, start: false }
  return { decided: true, start: !list.length }
}

export function clipboardKey(e: { type: string; key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, hasSelection: boolean, onMac: boolean): 'copy' | 'paste' | 'select-all' | null {
  if (e.type !== 'keydown' || e.altKey) return null
  const k = e.key.toLowerCase()
  if (onMac) {
    if (!e.metaKey || e.ctrlKey) return null
    return k === 'c' ? 'copy' : k === 'v' ? 'paste' : k === 'a' ? 'select-all' : null
  }
  if (!e.ctrlKey || e.metaKey) return null
  if (k === 'c') return e.shiftKey || hasSelection ? 'copy' : null
  if (k === 'v') return 'paste'
  return null
}
