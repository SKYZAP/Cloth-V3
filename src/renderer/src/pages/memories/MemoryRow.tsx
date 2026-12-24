import { useState } from 'react'
import { X } from '@phosphor-icons/react'
import type { MemoryRecord } from '@shared/memory'
import { timeAgo } from '@/lib/format'
import { useApp } from '@/lib/store'
import { Button, IconButton } from '@/components/ui'
import { MemoryForm, type MemoryDraft } from './MemoryForm'

const DISTILLED = 'auto-distilled'

const lastPart = (id: string) => id.split(/[\\/]/).filter(Boolean).pop() ?? id

function Origin({ memory: m }: { memory: MemoryRecord }) {
  const when = timeAgo(m.createdAt)
  if (!m.sourceSession) return <>{`${m.tags.includes(DISTILLED) ? 'Learned from a chat' : 'Added by you'}, ${when}`}</>
  if (!m.sourceTitle) return <>{`From a chat you deleted, ${when}`}</>
  return (
    <>
      From{' '}
      <button type="button" onClick={() => useApp.getState().openChatById(m.sourceSession!)} className="underline-offset-2 hover:text-fg hover:underline">
        {m.sourceTitle}
      </button>
      , {when}
    </>
  )
}

export function MemoryRow({ memory: m, names, hideScope, onSave, onForget }: { memory: MemoryRecord; names: Record<string, string>; hideScope: boolean; onSave(d: MemoryDraft): Promise<boolean>; onForget(): void }) {
  const [editing, setEditing] = useState(false)
  const scope = m.scope === 'global' ? 'Every chat' : m.scope === 'repo' ? lastPart(m.scopeId) : (names[m.scopeId] ?? m.scopeId)
  const tags = m.tags.filter((t) => t !== DISTILLED)
  if (editing)
    return (
      <li className="border-t border-line px-4 py-3 first:border-t-0">
        <MemoryForm
          memory={m}
          submit="Save"
          onCancel={() => setEditing(false)}
          onSubmit={async (d) => {
            if (await onSave(d)) setEditing(false)
          }}
        />
      </li>
    )
  return (
    <li className="flex items-center gap-3 border-t border-line px-4 py-3 first:border-t-0 mobile:flex-wrap">
      <div className="min-w-0 flex-1 mobile:basis-full">
        <p className="selectable max-w-[90ch] break-words text-ui">{m.content}</p>
        <p className="mt-0.5 text-caption text-dim">
          <Origin memory={m} />
          {tags.length > 0 && <span>{`. Tags: ${tags.join(', ')}`}</span>}
        </p>
      </div>
      {!hideScope && (
        <span className="max-w-[180px] truncate rounded-md bg-tint/[0.08] px-2 py-1 text-caption font-medium" title={m.scope === 'global' ? undefined : m.scopeId}>
          {scope}
        </span>
      )}
      <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
        Edit
      </Button>
      {hideScope ? (
        <Button size="sm" onClick={onForget}>
          Forget
        </Button>
      ) : (
        <IconButton title="Forget" aria-label="Forget this memory" onClick={onForget}>
          <X size={14} />
        </IconButton>
      )}
    </li>
  )
}
