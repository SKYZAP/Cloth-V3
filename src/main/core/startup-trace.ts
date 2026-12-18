const t0 = performance.timeOrigin
const marks: [string, number][] = [['main starts', Math.round(Date.now() - t0)]]

export function mark(step: string): void {
  const ms = Math.round(Date.now() - t0)
  marks.push([step, ms])
  if (process.env.CLOTH_STARTUP_TRACE) console.log(`[startup] ${step} ${ms}ms`)
}

export function summary(): string {
  return marks.map(([s, ms]) => `${s} ${ms}ms`).join(' · ')
}
