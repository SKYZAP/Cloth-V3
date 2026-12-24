import { useRef, type ReactNode } from 'react'
import clsx from 'clsx'
import { Check, X } from '@phosphor-icons/react'
import { useFocusOnOpen } from '@/lib/hooks'
import { buttonsTopRight } from '@/lib/platform'
import { Logo } from './Logo'

const STEPS = ['Where Cloth runs', 'Your model', 'First chat']

export function SetupPage({ step, title, lede, children, footer, onClose }: { step: 1 | 2; title: string; lede: string; children: ReactNode; footer: ReactNode; onClose(): void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useFocusOnOpen(true, heading, [step])
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="setup-title" className="fixed inset-0 z-50 flex bg-bg mobile:flex-col">
      <div aria-hidden="true" className="drag absolute inset-x-0 top-0 h-8 mobile:hidden" />
      <aside className="flex w-[280px] shrink-0 flex-col border-r border-line bg-panel p-7 pt-10 max-[860px]:w-[210px] max-[860px]:px-5 mobile:w-full mobile:border-r-0 mobile:border-b mobile:px-4 mobile:py-3">
        <div className="flex items-center gap-2.5 text-section font-semibold text-fg">
          <Logo size={22} />
          Set up Cloth
        </div>
        <ol aria-label="Steps" className="mt-10 grid gap-4 mobile:mt-3 mobile:flex mobile:gap-3">
          {STEPS.map((label, i) => {
            const n = i + 1
            const on = n === step
            return (
              <li key={label} aria-current={on ? 'step' : undefined} className={clsx('flex items-center gap-3 text-ui mobile:gap-1.5 mobile:text-caption', on ? 'font-semibold text-fg' : 'text-muted')}>
                <span className={clsx('grid h-6 w-6 shrink-0 place-items-center rounded-full text-caption font-semibold', on ? 'bg-crimson text-white' : n < step ? 'bg-elev-2 text-ok' : 'bg-elev-2 text-fg')}>
                  {n < step ? <Check size={12} weight="bold" aria-label="Done" /> : n}
                </span>
                {label}
              </li>
            )
          })}
        </ol>
        <p className="mt-auto text-ui text-muted mobile:hidden">Folders, languages and imports can wait. Cloth asks when it needs them.</p>
      </aside>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <button type="button" aria-label="Close setup" onClick={onClose} className={clsx('no-drag absolute right-4 z-10 grid h-8 w-8 place-items-center rounded-lg text-dim outline-none hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line mobile:right-2 mobile:top-2 mobile:h-11 mobile:w-11', buttonsTopRight ? 'top-12' : 'top-4')}>
          <X size={16} />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto grid max-w-[920px] gap-6 px-8 pt-14 pb-6 mobile:px-4 mobile:pt-6">
            <div className="grid gap-2">
              <h1 ref={heading} tabIndex={-1} id="setup-title" className="outline-none pr-10 text-figure font-bold tracking-tight text-fg">
                {title}
              </h1>
              <p className="text-body text-muted">{lede}</p>
            </div>
            {children}
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-[920px] flex-wrap items-center gap-3 px-8 py-6 mobile:px-4 mobile:py-3">{footer}</div>
      </div>
    </div>
  )
}
