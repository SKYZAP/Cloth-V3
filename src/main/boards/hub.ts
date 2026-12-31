import type { BoardLink, BoardOverview, TrackerConnectInput, TrackerKind } from '@shared/boards'
import type { Ctx } from '../core/context'
import { BoardService, type BoardDeps } from './boards'
import { activeKind, adoptConnections, KINDS, savedBoard, setActive } from './connections'

export class BoardHub {
  private services: Record<TrackerKind, BoardService>

  constructor(
    private ctx: Ctx,
    deps: BoardDeps
  ) {
    adoptConnections(ctx.kv)
    const make = (kind: TrackerKind) => new BoardService(ctx, deps, kind)
    this.services = { cloth: make('cloth'), plane: make('plane'), jira: make('jira') }
  }

  get active(): BoardService {
    return this.services[activeKind(this.ctx.kv)]
  }

  start(): void {
    for (const s of Object.values(this.services)) s.start()
  }

  stop(): void {
    for (const s of Object.values(this.services)) s.stop()
  }

  async connect(input: TrackerConnectInput): Promise<BoardOverview> {
    const board = this.services[input.kind]
    await board.connect(input)
    setActive(this.ctx.kv, input.kind)
    return board.overview()
  }

  async disconnect(): Promise<BoardOverview> {
    const gone = activeKind(this.ctx.kv)
    this.services[gone].disconnect()
    setActive(this.ctx.kv, KINDS.find((k) => savedBoard(this.ctx.kv, k)) ?? null)
    this.ctx.emit('boards', { type: 'changed' })
    return this.active.overview()
  }

  async open(kind: TrackerKind, projectId: string): Promise<BoardOverview> {
    if (!savedBoard(this.ctx.kv, kind)) throw new Error('That board is no longer connected')
    const board = this.services[kind]
    await board.choose(projectId)
    setActive(this.ctx.kv, kind)
    await board.sync()
    return board.overview()
  }

  links(): Record<string, BoardLink> {
    return Object.assign({}, ...KINDS.map((k) => this.services[k].links()))
  }
}
