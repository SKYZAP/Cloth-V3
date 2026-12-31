import type { BoardProjectSettings, TrackerState } from '@shared/boards'
import { LOCAL_STATE_MAP } from './local'
import { defaultStateMap } from './trackers'

export type StoredSettings = Partial<BoardProjectSettings> & { flow?: number }

const FLOW = 3
const REVIEW_ROUNDS = 2
const CHECK_FIXES = 0
const FEEDBACK_ROUNDS = 3
const DEFAULT_COMMANDS = ['npm test', 'npm run', 'npx tsc', 'npx vitest', 'pnpm test', 'pnpm run', 'yarn test']
const clamp = (n: unknown, lo: number, hi: number, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback)

const rounds = (s: Partial<BoardProjectSettings> | undefined) => ({
  reviewRounds: clamp(s?.reviewRounds, 1, 5, REVIEW_ROUNDS),
  checkFixes: clamp(s?.checkFixes, 0, 5, CHECK_FIXES),
  feedbackRounds: clamp(s?.feedbackRounds, 0, 5, FEEDBACK_ROUNDS)
})

export function boardSettings(saved: StoredSettings | undefined, trackerStates: TrackerState[] | null): BoardProjectSettings {
  const mapped = (saved?.flow ?? 0) >= 2
  const stateMap = trackerStates
    ? ({ ...defaultStateMap(trackerStates), ...Object.fromEntries(Object.entries(saved?.stateMap ?? {}).filter(([k, v]) => v && (mapped || k !== 'rev'))) } as BoardProjectSettings['stateMap'])
    : { ...LOCAL_STATE_MAP }
  const git = saved?.git === 'commit' || saved?.git === 'pr' ? saved.git : 'none'
  return {
    repo: saved?.repo ?? null,
    stateMap,
    git,
    trackerUpdates: saved?.trackerUpdates === true,
    approvals: saved?.approvals === true,
    ...rounds(saved),
    prReplies: saved?.prReplies === true,
    autoMerge: git === 'pr' && saved?.autoMerge === true,
    agents: saved?.agents ?? { planner: null, reviewer: null, implementer: null },
    commands: saved?.commands ?? DEFAULT_COMMANDS
  }
}

export function changedSettings(now: BoardProjectSettings, patch: Partial<BoardProjectSettings>): BoardProjectSettings & { flow: number } {
  const next = { ...now, ...patch }
  if (patch.stateMap) next.stateMap = { ...now.stateMap, ...patch.stateMap }
  if (patch.agents) next.agents = { ...now.agents, ...patch.agents }
  if (patch.commands) next.commands = patch.commands.map((c) => c.trim()).filter(Boolean)
  if (next.git !== 'pr') next.autoMerge = false
  return { ...next, ...rounds(next), flow: FLOW }
}
