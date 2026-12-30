import { useState } from 'react'
import { CopySimple, Minus, Square, X } from '@phosphor-icons/react'
import clsx from 'clsx'
import { useOnWindowResize } from '@/lib/hooks'

const BUTTON = 'flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors'
const QUIET = 'hover:bg-tint/[0.06] hover:text-fg'

export function WindowButtons() {
  const [maximized, setMaximized] = useState(false)

  useOnWindowResize(() => void window.cloth.windowButton?.('state').then(setMaximized))

  return (
    <div role="group" aria-label="Window" data-window-buttons className="no-drag fixed right-4 top-4 z-[100] flex gap-1">
      <button type="button" tabIndex={-1} aria-label="Minimize" onClick={() => void window.cloth.windowButton?.('minimize')} className={clsx(BUTTON, QUIET)}>
        <Minus size={16} />
      </button>
      <button type="button" tabIndex={-1} aria-label={maximized ? 'Restore' : 'Maximize'} onClick={() => void window.cloth.windowButton?.('maximize').then(setMaximized)} className={clsx(BUTTON, QUIET)}>
        {maximized ? <CopySimple size={16} /> : <Square size={16} />}
      </button>
      <button type="button" tabIndex={-1} aria-label="Close window" onClick={() => void window.cloth.windowButton?.('close')} className={clsx(BUTTON, 'hover:bg-crimson hover:text-white')}>
        <X size={16} />
      </button>
    </div>
  )
}
