import { useRef, useState } from 'react'
import type { ChatSession, UiMessage } from '@shared/types'
import { docsVersion } from '@shared/tickets'
import { api, useAsync, useEvent } from '@/lib/api'
import { useChatRuntime } from '@/lib/chatRuntime'
import { useSyncEffect } from '@/lib/hooks'
import { buildItem, chatItem, openspecItems, planItem, refKey, type ItemRef } from '@/lib/planItems'
import { PlansHome, type HomeState } from './PlansHome'
import { PlanView } from './PlanView'
import { takePlan, useSetupNav } from './setupNav'

type View = { item: ItemRef; page: string | null; focus: boolean }

export function SpecTab({ session, messages, visible }: { session: ChatSession; messages: UiMessage[]; visible: boolean }) {
  const running = useChatRuntime((s) => s.runningIds.includes(session.id))
  const [view, setView] = useState<View | null>(null)
  const [home, setHome] = useState<HomeState>({ query: '', open: new Set() })
  const left = useRef<string | null>(null)
  const version = docsVersion(messages)
  const plans = useAsync(() => api.plans.list(), [version, visible])
  const builds = useAsync(() => api.panel.builds(session.id), [session.id, version, visible])
  const last = useRef<Awaited<ReturnType<typeof api.panel.openspec>> | undefined>(undefined)
  const openspec = useAsync(async () => (visible || !last.current ? (last.current = await api.panel.openspec(session.id)) : last.current), [session.id, visible])
  useEvent('chat', (e) => {
    if (e.sessionId === session.id && (e.type === 'end' || e.type === 'setup') && visible) void openspec.reload()
  })
  const here = chatItem(session, plans.data ?? [])
  const asked = useSetupNav((n) => n.plan)
  useSyncEffect(() => {
    if (!asked) return
    const item = asked.file ? { kind: 'plan' as const, id: asked.file } : here
    left.current = null
    setView(item && { item, page: null, focus: false })
    takePlan(asked.seq)
  }, [asked?.seq])

  if (view)
    return (
      <PlanView
        key={refKey(view.item)}
        place={view}
        session={session}
        sessionId={session.id}
        messages={messages}
        visible={visible}
        running={running}
        onPage={(page) => setView({ ...view, page, focus: true })}
        onBack={() => {
          left.current = refKey(view.item)
          setView(null)
        }}
      />
    )
  const specs = openspecItems(openspec.data ?? { changes: null, specs: null })
  return (
    <PlansHome
      session={session}
      messages={messages}
      visible={visible}
      running={running}
      here={here}
      groups={[
        { name: 'Plans', items: (plans.data ?? []).map(planItem) },
        { name: 'Builds', items: (builds.data ?? []).map(buildItem) },
        { name: 'OpenSpec', items: specs.changes },
        { name: 'Specs', items: specs.specs }
      ]}
      loading={[plans, builds, openspec].some((a) => a.data === undefined && !a.error)}
      error={openspec.data?.initialised ? openspec.data.error : null}
      state={home}
      onState={setHome}
      back={left.current}
      onOpen={(item) => setView({ item: { kind: item.kind, id: item.id }, page: null, focus: true })}
    />
  )
}
