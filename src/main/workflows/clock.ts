import { Cron } from 'croner'
import type { MissedWhy } from '@shared/types'
import type { Ctx } from '../core/context'

export const LATE_MS = 5 * 60_000
const KEY = 'automation.clock'
const MOST = 500

interface Missed {
  count: number
  first: number
  last: number
  why: MissedWhy
  told: boolean
}

interface Entry {
  cron: string
  seen: number
  missed: Missed | null
}

export function slotsBetween(cron: string, after: number, until: number): { count: number; first: number; last: number } | null {
  const job = new Cron(cron, { paused: true })
  try {
    let count = 0
    let first = 0
    let last = 0
    let next = job.nextRun(new Date(after))
    while (next && next.getTime() <= until && count < MOST) {
      last = next.getTime()
      first ||= last
      count++
      next = job.nextRun(next)
    }
    if (count === MOST) last = job.previousRuns(1, new Date(until + 1000))[0]?.getTime() ?? last
    return count ? { count, first, last } : null
  } finally {
    job.stop()
  }
}

export class RunClock {
  constructor(
    private kv: Pick<Ctx['kv'], 'get' | 'set'>,
    public now: () => number = Date.now
  ) {}

  private all(): Record<string, Entry> {
    return this.kv.get<Record<string, Entry>>(KEY, {})
  }

  private edit(id: string, fn: (e: Entry | undefined) => Entry | null): void {
    const all = this.all()
    const next = fn(all[id])
    if (next) all[id] = next
    else if (all[id]) delete all[id]
    else return
    this.kv.set(KEY, all)
  }

  arm(id: string, cron: string): void {
    if (this.all()[id]?.cron !== cron) this.edit(id, () => ({ cron, seen: this.now(), missed: null }))
  }

  disarm(id: string): void {
    this.edit(id, () => null)
  }

  check(id: string, late: number, why: MissedWhy): 'due' | 'missed' | 'nothing' {
    const entry = this.all()[id]
    if (!entry) return 'nothing'
    const now = this.now()
    if (entry.seen > now + 60_000) {
      this.edit(id, () => ({ ...entry, seen: now }))
      return 'nothing'
    }
    const slots = slotsBetween(entry.cron, entry.seen, now)
    if (!slots) return 'nothing'
    const due = now - slots.last <= late
    const before = entry.missed
    const missed = due ? null : { count: slots.count + (before?.count ?? 0), first: before?.first ?? slots.first, last: slots.last, why, told: false }
    this.edit(id, () => ({ ...entry, seen: slots.last, missed }))
    return due ? 'due' : 'missed'
  }

  ran(id: string): void {
    this.edit(id, (e) => (e ? { ...e, seen: Math.max(e.seen, this.now()) } : null))
  }

  clear(id: string): boolean {
    const had = !!this.all()[id]?.missed
    if (had) this.edit(id, (e) => (e ? { ...e, missed: null } : null))
    return had
  }

  missed(): ({ id: string } & Missed)[] {
    return Object.entries(this.all()).flatMap(([id, e]) => (e.missed ? [{ id, ...e.missed }] : []))
  }

  tell(): boolean {
    const fresh = this.missed().filter((m) => !m.told)
    for (const m of fresh) this.edit(m.id, (e) => (e?.missed ? { ...e, missed: { ...e.missed, told: true } } : (e ?? null)))
    return fresh.length > 0
  }
}
