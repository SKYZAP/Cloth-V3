import { moveSample, newSample, playSample, type SampleAction, type SampleBoard, type SampleState } from '@shared/board-sample'
import type { Ctx } from '../core/context'

const KEY = 'boards.sample'
const LOCAL = 'boards.local'
const CONNECTION = 'boards.connection'
const SETTINGS = 'boards.settings'

export class SampleBoards {
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private ctx: Pick<Ctx, 'kv' | 'emit'>,
    private now: () => number = Date.now
  ) {}

  state(): SampleState {
    const hasOwn = !!this.ctx.kv.get<{ projects?: unknown[] }>(LOCAL, {}).projects?.length
    const saved = this.ctx.kv.get<SampleBoard | 'removed' | null>(KEY, null)
    const hadBoards = hasOwn || !!this.ctx.kv.get(CONNECTION, null) || Object.keys(this.ctx.kv.get<Record<string, unknown>>(SETTINGS, {})).length > 0
    if (hadBoards) return { board: null, removed: false, hasOwn }
    if (saved === 'removed') return { board: null, removed: true, hasOwn }
    return { board: this.keep(saved ? moveSample(saved, this.now()) : newSample(this.now())), removed: false, hasOwn }
  }

  play(action: SampleAction): SampleState {
    const { board } = this.state()
    if (!board) throw new Error('The sample board is closed')
    this.keep(playSample(board, action, this.now()))
    return this.state()
  }

  remove(): SampleState {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.ctx.kv.set(KEY, 'removed')
    return this.state()
  }

  restore(): SampleState {
    this.ctx.kv.set(KEY, null)
    return this.state()
  }

  private keep(board: SampleBoard): SampleBoard {
    this.ctx.kv.set(KEY, board)
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const turns = board.tickets.flatMap((t) => (t.column === 'working' && t.turnsAt ? [t.turnsAt] : []))
    if (turns.length) {
      this.timer = setTimeout(() => this.ctx.emit('boards', { type: 'changed' }), Math.max(50, Math.min(...turns) - this.now() + 50))
      this.timer.unref?.()
    }
    return board
  }
}
