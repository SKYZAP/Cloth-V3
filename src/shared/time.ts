export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export function throttle<T>(fn: (v: T) => void, ms: number): ((v: T) => void) & { cancel(): void } {
  let last = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: { v: T } | null = null
  const flush = () => {
    timer = null
    if (!pending) return
    const { v } = pending
    pending = null
    last = Date.now()
    fn(v)
  }
  const call = (v: T) => {
    pending = { v }
    if (timer) return
    const wait = last + ms - Date.now()
    if (wait <= 0) flush()
    else timer = setTimeout(flush, wait)
  }
  return Object.assign(call, {
    cancel: () => {
      if (timer) clearTimeout(timer)
      timer = null
      pending = null
    }
  })
}
