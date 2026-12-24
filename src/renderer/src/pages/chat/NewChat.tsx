import { useState } from 'react'
import { Clock, FileText, MagnifyingGlass, RocketLaunch, TerminalWindow, X, type Icon } from '@phosphor-icons/react'
import type { Agent, ChatSession } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { openNewAutomation, useStarters } from '@/lib/starters'
import { attempt, useApp } from '@/lib/store'
import { Logo } from '@/components/Logo'
import { ModelPicker } from '@/components/ModelPicker'
import { Button, IconButton } from '@/components/ui'
import { pickFiles } from './Attachments'

export interface NewChatActions {
  draft(text: string): void
  attach(files: File[]): Promise<void>
  browse(): Promise<void> | void
  update(patch: Partial<ChatSession>): Promise<void>
}

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

const caretToEnd = () =>
  requestAnimationFrame(() => {
    const el = document.activeElement
    if (el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length)
  })

export function NewChat({ session, agent, actions }: { session: ChatSession; agent: Agent | null; actions: NewChatActions }) {
  const [busy, setBusy] = useState(false)
  const pending = useStarters((s) => (s.draft?.sessionId === session.id ? s.draft.text : null))
  const defaultModel = useApp((s) => s.settings?.defaultModel ?? null)

  const write = (text: string) => {
    actions.draft(text)
    caretToEnd()
  }

  useSyncEffect(() => {
    if (pending === null) return
    useStarters.setState({ draft: null })
    write(pending)
  }, [pending])
  useSyncEffect(() => {
    if (!session.model && defaultModel) void actions.update({ model: defaultModel })
  }, [session.model, defaultModel])

  const place = session.workspace ? nameOf(session.workspace) : session.container ? 'the container' : null

  const inFolder = async (text: (name: string) => string) => {
    if (place) return write(text(place))
    const [folder] = (await attempt(() => api.app.pickPaths({ directory: true, title: 'Choose a folder for this chat' }))) ?? []
    if (!folder) return
    await actions.update({ workspace: folder })
    write(text(nameOf(folder)))
  }

  const fromFiles = async () => {
    const text = 'Write a one-page summary of the attached files.'
    if (isMobile) {
      await actions.browse()
      return write(text)
    }
    const files = (await attempt(pickFiles)) ?? []
    if (!files.length) return
    await actions.attach(files)
    write(text)
  }

  const run = (job: () => Promise<void> | void) => async () => {
    if (busy) return
    setBusy(true)
    await job()
    setBusy(false)
  }

  const starts: { title: string; detail: string; icon: Icon; go(): Promise<void> | void }[] = [
    { title: 'Ask about a folder', detail: place ? `Find answers in ${place}` : 'Find answers in code or documents', icon: MagnifyingGlass, go: () => inFolder((name) => `What is in ${name}, and how is it organised?`) },
    { title: 'Fix or build something', detail: 'Cloth shows each change', icon: TerminalWindow, go: () => inFolder((name) => `Fix or build this in ${name}: `) },
    { title: 'Write from my files', detail: 'Reports, notes and summaries', icon: FileText, go: fromFiles },
    { title: 'Do something regularly', detail: 'Turn it into an automation', icon: Clock, go: openNewAutomation }
  ]

  return (
    <div className="flex min-h-[max(300px,calc(100vh-350px))] flex-col items-center justify-center mobile:min-h-0 mobile:justify-start mobile:pt-8">
      <Logo size={40} />
      <h2 className="mt-4 text-center text-2xl font-semibold tracking-tight [text-wrap:balance]">{agent ? agent.name : 'What would you like done?'}</h2>
      {agent?.purpose && <p className="mt-1 max-w-md text-center text-ui text-muted [text-wrap:balance]">{agent.purpose}</p>}
      <div className="mt-6 grid w-full grid-cols-2 gap-2.5 mobile:grid-cols-1">
        {starts.map((s) => (
          <button
            key={s.title}
            type="button"
            onClick={() => void run(s.go)()}
            className="flex items-center gap-3.5 rounded-card border border-line bg-panel px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            <s.icon size={17} className="shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate text-body font-medium text-fg">{s.title}</span>
              <span className="block truncate text-caption text-muted">{s.detail}</span>
            </span>
          </button>
        ))}
      </div>
      <SetupNote session={session} onModel={(model) => void actions.update({ model })} />
    </div>
  )
}

function SetupNote({ session, onModel }: { session: ChatSession; onModel(model: ChatSession['model']): void }) {
  const settings = useApp((s) => s.settings)
  const providers = useApp((s) => s.providers)
  const openOnboarding = useApp((s) => s.openOnboarding)
  const updateSettings = useApp((s) => s.updateSettings)
  const setPage = useApp((s) => s.setPage)
  if (!settings) return null

  if (!session.model) {
    if (settings.defaultModel) return null
    const usable = providers.some((p) => p.enabled && p.models.some((m) => !m.embedding && !m.image))
    return (
      <div role="status" className="mt-4 flex w-full flex-wrap items-center gap-3 rounded-card border border-line-strong bg-elev px-4 py-3">
        <div className="min-w-48 flex-1">
          <div className="text-ui font-semibold text-fg">{usable ? 'Pick a model to start' : 'Cloth needs a model before it can answer'}</div>
          <div className="text-caption text-muted">{usable ? 'You can change it at any time.' : 'Run one on this computer, or connect an account. You can write your message first.'}</div>
        </div>
        {usable ? (
          <ModelPicker value={null} onChange={onModel} />
        ) : (
          <Button variant="primary" onClick={() => (isMobile ? setPage('providers') : openOnboarding('model'))}>
            Set up a model
          </Button>
        )}
      </div>
    )
  }

  const state = settings.onboarding
  const left = (state?.skipped ?? []).filter((s) => s !== 'welcome')
  if (isMobile || !state || state.cardDismissed || (state.completedAt && !left.length)) return null
  return (
    <div className="mt-4 flex w-full items-center gap-3 rounded-card border border-line px-4 py-2.5">
      <RocketLaunch size={16} className="shrink-0 text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-ui text-muted">{left.length ? `Setup has ${left.length} step${left.length === 1 ? '' : 's'} left` : 'Setup isn’t finished'}</span>
      <Button size="sm" onClick={() => openOnboarding(left[0] ?? state.step)}>
        Continue setup
      </Button>
      <IconButton aria-label="Hide setup reminder" onClick={() => void updateSettings({ onboarding: { ...state, cardDismissed: true } })}>
        <X size={13} />
      </IconButton>
    </div>
  )
}
