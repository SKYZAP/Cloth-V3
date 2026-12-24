import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { CaretRight, Check } from '@phosphor-icons/react'
import type { ToolTrace } from '@shared/types'
import { BottomSheet } from '@/components/BottomSheet'
import { DiffView } from '@/components/DiffView'
import { confirmAction } from '@/components/ui'
import { reviewOf, type ReviewFile } from './changes'
import { PhoneButton } from './parts'

const fileCount = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

function Count({ file }: { file: Pick<ReviewFile, 'isNew' | 'added' | 'removed' | 'undone'> }) {
  if (file.undone) return <>Undone</>
  if (file.isNew) return <>New</>
  return <>{[file.added ? `+${file.added}` : '', file.removed ? `−${file.removed}` : ''].filter(Boolean).join(' ') || 'No lines'}</>
}

export function PhoneChangedFiles({ traces, onUndo }: { traces: ToolTrace[]; onUndo?(toolCallId: string): Promise<void> }) {
  const review = useMemo(() => reviewOf(traces), [traces])
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!review.files.length) return null
  const { files, added, removed, undoable } = review
  const canUndo = !!onUndo && undoable.length > 0

  const show = (file: string | null) => {
    setPath(file)
    setOpen(true)
  }
  const undoAll = async () => {
    if (!onUndo) return
    const sure = await confirmAction(`This puts ${fileCount(files.length)} back to how ${files.length === 1 ? 'it was' : 'they were'} before this reply.`, {
      title: 'Undo all changes?',
      confirmLabel: 'Undo all',
      danger: true
    })
    if (!sure) return
    setBusy(true)
    try {
      for (const id of undoable) await onUndo(id)
    } finally {
      setBusy(false)
    }
  }
  const undoButton = canUndo && (
    <PhoneButton className="flex-1" busy={busy} onClick={() => void undoAll()}>
      Undo all
    </PhoneButton>
  )

  return (
    <section aria-label="Changed files" className="my-3 rounded-xl border border-line-strong bg-panel p-4">
      <div className="flex items-center gap-2.5 pb-2">
        <Check size={16} className="shrink-0 text-ok" aria-hidden="true" />
        <h3 className="min-w-0 flex-1 truncate text-body font-semibold text-fg">
          {fileCount(files.length)} {undoable.length ? 'changed' : 'changed, then undone'}
        </h3>
        <span className="shrink-0 text-ui tabular-nums text-dim">
          +{added} −{removed}
        </span>
      </div>
      <ul className="mb-2">
        {files.map((f) => (
          <li key={f.path} className="border-t border-line">
            <button
              type="button"
              onClick={() => show(f.path)}
              className="flex min-h-12 w-full items-center gap-2 text-left outline-none active:bg-elev focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <span className={clsx('min-w-0 flex-1 truncate text-body', f.undone ? 'text-dim line-through' : 'text-fg')}>{f.name}</span>
              <span className="shrink-0 text-ui tabular-nums text-dim">
                <Count file={f} />
              </span>
              <CaretRight size={13} className="shrink-0 text-dim" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <PhoneButton tone="primary" className="flex-1" onClick={() => show(files[0].path)}>
          Review
        </PhoneButton>
        {undoButton}
      </div>
      <BottomSheet portal open={open} onClose={() => setOpen(false)} title={`${fileCount(files.length)} changed`} description={`+${added} −${removed}`} snapPoints={[0.92]}>
        <div className="space-y-2">
          {files.map((f) => (
            <FileReview key={f.path} file={f} open={path === f.path} onToggle={() => setPath(path === f.path ? null : f.path)} />
          ))}
          {undoButton && <div className="flex pt-2">{undoButton}</div>}
        </div>
      </BottomSheet>
    </section>
  )
}

function FileReview({ file, open, onToggle }: { file: ReviewFile; open: boolean; onToggle(): void }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-bg">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
      >
        <CaretRight size={13} className={clsx('shrink-0 text-dim transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={clsx('block truncate text-body', file.undone ? 'text-dim line-through' : 'text-fg')}>{file.name}</span>
          {file.folder && <span className="block truncate text-caption text-dim">{file.folder}</span>}
        </span>
        <span className="shrink-0 text-ui tabular-nums text-dim">
          <Count file={file} />
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line p-2">
          {file.diffs.length ? file.diffs.map((diff, i) => <DiffView key={i} diff={diff} maxHeight={null} filePath={file.path} />) : <p className="px-1 py-2 text-ui text-dim">There are no lines to show for this file.</p>}
        </div>
      )}
    </div>
  )
}
