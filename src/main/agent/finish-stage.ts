import { join } from 'node:path'
import type { ReviewFinding, SpecWorkflow, StageGate } from '@shared/types'
import { runGate, type GateResult } from './gate'
import type { Ctx, ToolDetails } from './tools'
import { docsOnly, earlierSpec, openTickets, proofGap, specGap } from './workflow'

interface FinishParams {
  summary: string[]
  files?: string[]
  slug?: string
  unfinished?: string[]
  findings?: { axis: ReviewFinding['axis']; fix: boolean; title: string; where?: string; proof?: { command: string; observed: string; expected?: string }; status?: 'open' | 'fixed' }[]
  rounds?: number
  attention?: string[]
}

const GIVE_WAY = 3

async function doneGate(w: SpecWorkflow, ctx: Ctx): Promise<GateResult | null> {
  const root = ctx.scope.workspace
  if ((w.stage !== 'build' && w.stage !== 'review') || !root || !w.base) return null
  const settings = ctx.deps.settings
  const checks = !ctx.scope.container && settings ? { checks: settings.get().codeChecks, toolsDir: ctx.deps.formattersDir ?? null } : null
  return runGate({ root, base: w.base, rulesDir: ctx.deps.rulesDir ?? null, checks })
}

export async function finishStage(p: FinishParams, ctx: Ctx): Promise<{ text: string; details: ToolDetails; terminate: boolean }> {
  const w = ctx.scope.workflow?.()
  if (!w || w.stage === 'done') throw new Error('This chat is not running a workflow stage')
  const summary = (p.summary ?? []).map((x) => String(x).trim()).filter(Boolean)
  if (!summary.length) throw new Error('Say what the stage produced')
  const slug = p.slug?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  const specs = ctx.scope.specsDir ?? null
  if (slug && slug !== w.slug && specs && (await earlierSpec(specs, slug)))
    throw new Error(`${specs}/${slug} is an earlier, finished spec. Give this feature its own new slug; if it changes that feature, name the earlier spec and its criteria under "Changes to earlier specs".`)
  if (slug) ctx.scope.setWorkflowSlug?.(slug)
  const named = slug || w.slug
  if (docsOnly(w)) {
    if (!named) throw new Error('Grill ends with the spec written: give its slug (the folder the spec is in)')
    const gap = specs ? await specGap(specs, named) : null
    if (gap && (ctx.scope.refused?.() ?? GIVE_WAY) < GIVE_WAY) throw new Error(gap)
  }
  if (w.stage === 'build' && w.slug && specs) {
    const unfinished = new Set((p.unfinished ?? []).map((n) => String(n).replace(/\D/g, '').padStart(2, '0')))
    const open = (await openTickets(join(specs, w.slug, 'tickets'))).filter((n) => !unfinished.has(n))
    if (open.length)
      throw new Error(
        `${open.length === 1 ? 'Ticket' : 'Tickets'} ${open.join(', ')} still ${open.length === 1 ? 'has' : 'have'} unticked criteria. Tick each criterion that is met in its ticket file (- [x]); list a ticket left partly done in \`unfinished\` and say what is left in the summary.`
      )
  }
  const unproven = w.stage === 'build' && w.slug && specs && ctx.scope.workspace ? await proofGap(specs, w.slug, ctx.scope.workspace) : null
  const checked = await doneGate(w, ctx)
  const refusal = [checked?.refusal, unproven].filter(Boolean).join('\n\n')
  if (refusal && (ctx.scope.refused?.() ?? GIVE_WAY) < GIVE_WAY) throw new Error(refusal)
  const problems = [...(checked?.problems ?? []), ...(unproven ? [unproven.split('. ')[0]] : [])]
  const files = [...new Set((p.files ?? []).map((f) => String(f).trim().replace(/\\/g, '/')).filter(Boolean))]
  const axes: ReviewFinding['axis'][] = ['spec', 'break', 'safety', 'standards']
  const findings: ReviewFinding[] =
    w.stage === 'review'
      ? (p.findings ?? [])
          .map((f): ReviewFinding => {
            const proof = f.proof && String(f.proof.command ?? '').trim() && String(f.proof.observed ?? '').trim() ? f.proof : null
            return {
              axis: axes.includes(f.axis) ? f.axis : 'spec',
              fix: !!f.fix,
              title: String(f.title ?? '').trim(),
              ...(f.where?.trim() ? { where: f.where.trim() } : {}),
              ...(proof ? { proof: { command: proof.command.trim(), observed: proof.observed.trim(), ...(proof.expected?.trim() ? { expected: proof.expected.trim() } : {}) } } : {}),
              ...(f.status === 'fixed' ? { status: 'fixed' as const } : f.fix ? { status: 'open' as const } : {})
            }
          })
          .filter((f) => f.title)
      : []
  const attention = w.stage === 'review' ? (p.attention ?? []).map((a) => String(a).trim()).filter((a) => a && !/^(none|nothing)\.?$/i.test(a)) : []
  const rounds = w.stage === 'review' && typeof p.rounds === 'number' && p.rounds > 0 ? Math.floor(p.rounds) : 0
  const gate: StageGate = {
    stage: w.stage,
    summary,
    ...(files.length ? { files } : {}),
    ...(findings.length ? { findings } : {}),
    ...(rounds ? { rounds } : {}),
    ...(attention.length ? { attention } : {}),
    ...(problems.length ? { problems } : {}),
    ...(checked?.ignoresAdded.length ? { ignores: checked.ignoresAdded } : {})
  }
  ctx.scope.stageFinished?.(gate)
  return {
    text: ctx.scope.unattended?.() ? 'Stage finished. Stop here: Cloth starts the next one.' : 'Shown to the person. Stop here: they approve it (the next stage starts) or ask for changes.',
    details: { stageGate: gate },
    terminate: true
  }
}
