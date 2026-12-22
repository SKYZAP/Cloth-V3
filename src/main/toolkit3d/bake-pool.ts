import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { bakeKernel, type KernelJob, type KernelScene } from './bake-kernel'

const START = `const { parentPort, workerData } = require('node:worker_threads')
const kernel = (${bakeKernel.toString()})(workerData)
parentPort.on('message', (job) => { kernel.run(job); parentPort.postMessage(0) })`

type Span<T> = T extends KernelJob ? Omit<T, 'from' | 'to'> : never

export class BakePool {
  private readonly workers: Worker[]
  private failure: Error | null = null
  private wake: (() => void)[] = []

  constructor(scene: KernelScene, private readonly signal?: AbortSignal) {
    const count = Math.max(1, Math.min(10, availableParallelism() - 2))
    this.workers = Array.from({ length: count }, () => new Worker(START, { eval: true, workerData: scene }))
    for (const w of this.workers) {
      w.setMaxListeners(0)
      w.on('error', (e) => {
        this.failure ??= e instanceof Error ? e : new Error(String(e))
        this.wake.forEach((f) => f())
      })
    }
  }

  async run(total: number, job: Span<KernelJob>): Promise<void> {
    const size = Math.max(64, Math.ceil(total / (this.workers.length * 6)))
    let next = 0
    const drain = async (w: Worker): Promise<void> => {
      while (next < total && !this.failure) {
        this.signal?.throwIfAborted()
        const from = next
        next = Math.min(total, from + size)
        await new Promise<void>((done) => {
          this.wake.push(done)
          w.once('message', () => done())
          w.postMessage({ ...job, from, to: next })
        })
      }
    }
    await Promise.all(this.workers.map(drain))
    this.wake = []
    if (this.failure) throw this.failure
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate()))
  }
}
