import type { SpecWorkflow, StageGate, WorkflowStage } from '@shared/types'
import { errorMessage, warned } from '@shared/failures'
import { git, repoRoot } from '../panel/git'
import { verificationSkill } from './specs'
import { finishedAnyway, indexSpec, logFindings } from './workflow'
import { appendFeatureLog } from './worktrees'

export async function stageFacts(workspace: string | null, stage: WorkflowStage, from: string | undefined): Promise<{ base?: string; changed?: string[]; verify?: Awaited<ReturnType<typeof verificationSkill>> }> {
  if (!workspace || (stage !== 'build' && stage !== 'review')) return { base: from }
  const root = await repoRoot(workspace)
  const verify = await verificationSkill(workspace)
  const base = stage === 'build' && root ? (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim() || undefined : from
  if (stage !== 'review' || !base) return { base, verify }
  const names = async (args: string[]) => (root ? (await git(root, args)).stdout.split('\n').map((f) => f.trim()).filter(Boolean) : [])
  const fresh = (await names(['ls-files', '--others', '--exclude-standard'])).map((f) => `${f} (new, uncommitted)`)
  return { base, verify, changed: [...(await names(['diff', '--name-only', base])), ...fresh] }
}

export async function closeStage(specs: string, w: SpecWorkflow, next: WorkflowStage, gates: StageGate[], log: (what: string, detail: string) => void): Promise<void> {
  if (next === 'done' && w.slug) {
    await indexSpec(specs, w.slug).catch((err) => log('spec index failed', errorMessage(err)))
    await logFindings(specs, w.slug, gates.find((g) => g.stage === 'review')?.findings ?? []).catch((err) => log('findings log failed', errorMessage(err)))
  }
  const anyway = gates.find((g) => g.stage === w.stage)?.problems ?? []
  if (anyway.length) await appendFeatureLog(specs, w.slug, finishedAnyway(w.stage, anyway, w.autonomous)).catch(warned('writing the feature log'))
}
