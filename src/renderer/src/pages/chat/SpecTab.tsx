import { remember } from '@/lib/prefs'
import { useEffect, useState } from 'react'
import { useSetupNav } from './setupNav'
import { PlansPanel } from './PlansPanel'
import type { ChatSession, UiMessage } from '@shared/types'
import { Segmented } from '@/components/ui'
import { docsVersion, ticketProgress } from '@/lib/tickets'
import { SpecPanel } from './Workflow'
import { OpenSpecPanel } from './OpenSpec'

export type SpecMode = 'plans' | 'ship' | 'openspec'
const KEY = 'cloth.chat.specMode'

function runningMode(session: Pick<ChatSession, 'workflow' | 'openspec'>): SpecMode | null {
  if (session.openspec && session.openspec.step !== 'done') return 'openspec'
  if (session.workflow && session.workflow.stage !== 'done') return 'ship'
  return null
}

function savedMode(): SpecMode {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'openspec' || v === 'ship' ? v : 'plans'
  } catch {
    return 'plans'
  }
}

export function SpecTab({ session, messages, visible }: { session: ChatSession; messages: UiMessage[]; visible: boolean }) {
  const running = runningMode(session)
  const [mode, setMode] = useState<SpecMode>(() => running ?? savedMode())
  useEffect(() => {
    if (running) setMode(running)
  }, [running, session.id])
  const planReq = useSetupNav((n) => n.plan)
  useEffect(() => {
    if (planReq) setMode('plans')
  }, [planReq?.seq])
  const plansVersion = messages.filter((m) => m.blocks?.some((b) => b.type === 'tool' && b.trace.name === 'present_plan')).length
  const pick = (m: SpecMode) => {
    setMode(m)
    remember(KEY, m)
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Segmented
          value={mode}
          onChange={pick}
          items={[
            { value: 'plans', label: 'Plans', title: 'The plans Plan mode presented, kept in ~/.cloth/plans' },
            { value: 'ship', label: 'Build', title: 'The spec, glossary, decisions and tickets of this chat’s Build' },
            { value: 'openspec', label: 'OpenSpec', title: 'The folder’s OpenSpec changes and specs' }
          ]}
        />
        {running && (
          <span className="flex min-w-0 items-center gap-1.5 truncate text-caption text-dim">
            <span className={running === 'ship' ? 'h-1.5 w-1.5 shrink-0 rounded-full bg-mode' : 'h-1.5 w-1.5 shrink-0 rounded-full bg-ospec'} />
            {running === 'ship' ? 'Build' : 'OpenSpec'} is on in this chat
          </span>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0">
          {mode === 'plans' ? (
            <PlansPanel sessionId={session.id} focus={planReq?.file ?? null} version={plansVersion} />
          ) : mode === 'ship' ? (
            <SpecPanel sessionId={session.id} workflow={session.workflow} version={docsVersion(messages)} {...ticketProgress(messages)} />
          ) : (
            <OpenSpecPanel sessionId={session.id} visible={visible} />
          )}
        </div>
      </div>
    </div>
  )
}
