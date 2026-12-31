export const REST_AFTER = 60_000
export const WAITING_REST_AFTER = 60 * 60_000

export interface EngineLoad {
  screens: number
  running: string[]
  waiting: string[]
}

export function restAfter({ screens, running, waiting }: EngineLoad): number | null {
  if (screens) return null
  if (!running.length) return REST_AFTER
  return running.every((id) => waiting.includes(id)) ? WAITING_REST_AFTER : null
}

export class RestTimer {
  private since: number | null = null

  due(load: EngineLoad, now: number): boolean {
    const after = restAfter(load)
    if (after === null) {
      this.since = null
      return false
    }
    this.since ??= now
    return now - this.since >= after
  }
}
