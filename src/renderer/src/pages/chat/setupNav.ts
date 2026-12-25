import { create } from 'zustand'

export type SetupSection = 'knowledge' | 'skills' | 'tools' | 'mcp' | 'agent' | 'instructions' | 'context'

interface SetupNav {
  seq: number
  tab: 'setup' | 'agents' | 'spec' | 'files' | 'swatches'
  pending: { section: SetupSection; seq: number } | null
  run: { id: string; seq: number } | null
  file: { path: string; seq: number } | null
  plan: { file: string | null; seq: number } | null
}

export const useSetupNav = create<SetupNav>(() => ({ seq: 0, tab: 'setup', pending: null, run: null, file: null, plan: null }))

export function openSetupSection(section: SetupSection): void {
  const seq = useSetupNav.getState().seq + 1
  useSetupNav.setState({ seq, tab: 'setup', pending: { section, seq } })
}

export function takeSetupSection(seq: number): void {
  if (useSetupNav.getState().pending?.seq === seq) useSetupNav.setState({ pending: null })
}

export function openAgentRun(id: string): void {
  const seq = useSetupNav.getState().seq + 1
  useSetupNav.setState({ seq, tab: 'agents', run: { id, seq } })
}

export function takeAgentRun(seq: number): void {
  if (useSetupNav.getState().run?.seq === seq) useSetupNav.setState({ run: null })
}

export function openSpecDocs(): void {
  const seq = useSetupNav.getState().seq + 1
  useSetupNav.setState({ seq, tab: 'spec', plan: { file: null, seq } })
}

export function openPlan(file: string): void {
  const seq = useSetupNav.getState().seq + 1
  useSetupNav.setState({ seq, tab: 'spec', plan: { file, seq } })
}

export function takePlan(seq: number): void {
  if (useSetupNav.getState().plan?.seq === seq) useSetupNav.setState({ plan: null })
}

export function openWorkspaceFile(path: string): void {
  const seq = useSetupNav.getState().seq + 1
  useSetupNav.setState({ seq, tab: 'files', file: { path, seq } })
}

export function takeWorkspaceFile(seq: number): void {
  if (useSetupNav.getState().file?.seq === seq) useSetupNav.setState({ file: null })
}

export function openSwatchesTab(): void {
  useSetupNav.setState({ seq: useSetupNav.getState().seq + 1, tab: 'swatches' })
}
