import { useMemo } from 'react'
import type { ChatSession, UiMessage } from '@shared/types'
import { docsVersion, ticketProgress } from '@shared/tickets'
import { useAsync } from '@/lib/api'
import { loadBuild, loadChange, type PlanPage } from '@/lib/planFiles'
import { HERE, buildSteps, currentStep, humanName, openspecSteps, taskProgress, taskRows, ticketRows, type ItemRef, type Progress, type WorkRow } from '@/lib/planItems'

export interface PlanWork {
  name: string
  rows: WorkRow[]
  progress: Progress
  current: string | null
  pages: PlanPage[]
  finished: boolean
  folder: string | null
  loading: boolean
}

const NONE: ReadonlySet<string> = new Set()

export function useBuildWork(session: ChatSession, messages: UiMessage[], item: ItemRef, visible: boolean): PlanWork {
  const flow = item.id === HERE ? session.workflow : null
  const slug = item.id || (flow?.slug ?? null)
  const version = docsVersion(messages)
  const { data } = useAsync(() => loadBuild(session.id, slug), [session.id, slug, version, visible])
  const live = !!flow && flow.stage !== 'done'
  return useMemo(() => {
    const seen = flow ? ticketProgress(messages) : { active: NONE, finished: NONE }
    const steps = flow ? buildSteps(flow) : []
    const tickets = ticketRows(data?.tickets ?? [], seen.active, seen.finished, !live && (!!flow || !!data?.built))
    const rows = tickets.length || !live ? tickets : steps
    const progress = taskProgress(rows, false)
    return {
      name: data?.title ?? (slug ? humanName(slug) : 'New build'),
      rows,
      progress,
      current: live ? currentStep(flow.stage === 'build' ? tickets : [], steps) : null,
      pages: data?.pages ?? [],
      finished: !live && (!!flow || !!data?.built || (progress.total > 0 && progress.done === progress.total)),
      folder: slug ? `docs/specs/${slug}` : null,
      loading: !data
    }
  }, [data, flow, live, messages, slug])
}

export function useChangeWork(session: ChatSession, messages: UiMessage[], item: ItemRef, visible: boolean): PlanWork {
  const run = item.id === HERE ? session.openspec : null
  const name = item.id || (run?.change ?? null)
  const version = docsVersion(messages)
  const { data } = useAsync(async () => (name ? loadChange(session.id, name) : { tasks: '', pages: [] }), [session.id, name, version, visible])
  const live = !!run && run.step !== 'done'
  return useMemo(() => {
    const tasks = taskRows(data?.tasks ?? '')
    const applying = live && run.step === 'apply'
    const next = applying && !tasks.some((t) => t.status === 'doing') ? tasks.findIndex((t) => t.status !== 'done') : -1
    const listed = tasks.map((t, i) => (i === next ? { ...t, status: 'doing' as const } : t))
    const steps = run ? openspecSteps(run) : []
    const rows = listed.length || !live ? listed : steps
    const progress = taskProgress(rows)
    return {
      name: name ? humanName(name) : 'New change',
      rows,
      progress,
      current: live ? currentStep(applying ? listed : [], steps) : null,
      pages: data?.pages ?? [],
      finished: !live && progress.total > 0 && progress.done === progress.total,
      folder: name ? `openspec/changes/${name}` : null,
      loading: !data
    }
  }, [data, run, live, name])
}
