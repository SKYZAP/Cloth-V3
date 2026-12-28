import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Check, Cloud, Cpu } from '@phosphor-icons/react'
import { lemonadeRole } from '@shared/lemonade'
import { isExtra, setupStep, type OnboardingState } from '@shared/onboarding'
import { plural } from '@shared/text'
import type { ModelRef } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { ensureLemonade, isUp, useLemonade } from '@/pages/models/lemonade'
import { ensureLocal } from '@/pages/models/local'
import { useLocalPlan } from '@/pages/models/plan'
import { HERE, ON_HERE } from '@/pages/models/words'
import { SetupExtras } from './SetupExtras'
import { AccountModelStep, LocalModelStep } from './SetupModel'
import { SetupPage } from './SetupPage'
import { Button, confirmAction } from './ui'

type Where = 'local' | 'account'

export function Onboarding() {
  const { open, step: asked } = useApp((s) => s.onboarding)
  const settings = useApp((s) => s.settings)
  if (!open || !settings) return null
  const step = setupStep(asked, settings.onboarding)
  if (isExtra(step)) return <SetupExtras key={step} step={step} saved={settings.onboarding} />
  return <Setup initial={step} />
}

function Setup({ initial }: { initial: 'welcome' | 'model' }) {
  const close = useApp((s) => s.closeOnboarding)
  const finished = useApp((s) => !!s.settings?.onboarding?.completedAt)
  const [step, setStep] = useState(initial)
  const [where, setWhere] = useState<Where>(() => useApp.getState().settings?.onboarding?.where ?? 'local')
  const [asking, setAsking] = useState(false)
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
  }, [])

  const save = (patch: Partial<OnboardingState>) => {
    const { settings, updateSettings } = useApp.getState()
    return updateSettings({ onboarding: { ...(settings?.onboarding ?? { completedAt: null, skipped: [], step: 'welcome' }), ...patch } })
  }
  const go = (next: 'welcome' | 'model', to: Where = where) => {
    setStep(next)
    setWhere(to)
    if (!finished) void save({ step: next, where: to })
  }
  const later = async () => {
    if (asking) return
    if (finished) return close()
    setAsking(true)
    const leave = await confirmAction('You can carry on from a new chat, or from Settings.', { title: 'Finish setup later?', confirmLabel: 'Finish later', cancelLabel: 'Keep going' })
    setAsking(false)
    if (!leave) return
    await save({ step, where, skipped: useApp.getState().settings?.defaultModel ? [] : ['model'], cardDismissed: false })
    close()
  }
  useWindowKey((e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelectorAll('[aria-modal="true"]').length > 1) return
    if (step === 'model') {
      e.preventDefault()
      go('welcome')
    } else void later()
  }, [asking, finished, step, where])

  const start = async (model: ModelRef) => {
    await useApp.getState().updateSettings({ defaultModel: model })
    await save({ completedAt: Date.now(), step: 'modes', where, skipped: [], cardDismissed: false })
    close()
    const app = useApp.getState()
    try {
      const chat = await api.chat.create({ model })
      app.openChatById(chat.id)
    } catch (err) {
      app.toast(`Couldn’t start the chat: ${err instanceof Error ? err.message : String(err)}`, 'error')
      app.setPage('chat')
    }
  }

  if (step === 'model')
    return where === 'local' ? <LocalModelStep onBack={() => go('welcome')} onClose={() => void later()} onStart={start} onAccount={() => go('model', 'account')} /> : <AccountModelStep onBack={() => go('welcome')} onClose={() => void later()} onStart={start} />
  return (
    <SetupPage
      onClose={() => void later()}
      step={1}
      title="Where should Cloth do its thinking?"
      lede="You can change this for any chat later."
      footer={
        <>
          <Button variant="ghost" onClick={() => void later()}>
            {finished ? 'Close' : 'Set up later'}
          </Button>
          <span className="flex-1" />
          <Button variant="primary" onClick={() => go('model')}>
            Choose a model
          </Button>
        </>
      }
    >
      <WhereCards where={where} onPick={setWhere} />
    </SetupPage>
  )
}

function WhereCards({ where, onPick }: { where: Where; onPick(w: Where): void }) {
  const plan = useLocalPlan()
  const status = useLemonade((s) => s.status)
  const models = useLemonade((s) => s.models)
  const badge = !plan ? null : !plan.best ? 'No model fits well' : plan.best.place === 'ram' ? 'Works, but slowly' : `Good fit for ${HERE}`
  const downloaded = models.filter((m) => m.downloaded && lemonadeRole(m) === 'chat').length
  const found = isUp(status) ? `Lemonade Server${downloaded ? `, with ${plural(downloaded, 'chat model')} already downloaded` : ''}` : status?.installed ? 'Lemonade Server, which is off' : null
  return (
    <>
      <div role="group" aria-label="Where Cloth runs" className="grid gap-4 min-[860px]:grid-cols-2">
        <WhereCard on={where === 'local'} onPick={() => onPick('local')} icon={<Cpu size={24} />} title={ON_HERE} text="Your files and chats stay here." points={['Works offline', 'No account or API key', 'Free to use']} badge={badge} good />
        <WhereCard on={where === 'account'} onPick={() => onPick('account')} icon={<Cloud size={24} />} title="With an account" text="Uses a cloud model from a provider you choose." points={['Stronger on hard tasks', 'Needs an API key', 'Provider may charge you']} badge={null} />
      </div>
      {found && (
        <p className="flex items-center gap-2.5 rounded-[12px] bg-panel px-4 py-3.5 text-ui text-fg">
          <Check size={14} className="shrink-0 text-ok" aria-hidden="true" />
          Found on {HERE}: {found}.
        </p>
      )}
    </>
  )
}

function WhereCard({ on, onPick, icon, title, text, points, badge, good }: { on: boolean; onPick(): void; icon: ReactNode; title: string; text: string; points: string[]; badge: string | null; good?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={title}
      onClick={onPick}
      className={clsx('flex flex-col gap-3 rounded-[14px] border-2 bg-panel p-6 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line mobile:p-4', on ? 'border-crimson' : 'border-line hover:border-line-strong')}
    >
      <span className="flex min-h-6 items-center justify-between gap-3">
        <span aria-hidden="true" className={on ? 'text-crimson-text' : 'text-muted'}>
          {icon}
        </span>
        {badge && <span className="rounded-md bg-elev-2 px-2 py-0.5 text-caption font-medium text-fg">{badge}</span>}
      </span>
      <span>
        <span className="block text-title font-semibold text-fg">{title}</span>
        <span className="mt-1.5 block text-ui text-muted">{text}</span>
      </span>
      <span className="grid gap-2.5 pt-1">
        {points.map((p) => (
          <span key={p} className="flex items-center gap-2.5 text-ui text-fg">
            <Check size={12} aria-hidden="true" className={good ? 'text-ok' : 'text-muted'} />
            {p}
          </span>
        ))}
      </span>
    </button>
  )
}
