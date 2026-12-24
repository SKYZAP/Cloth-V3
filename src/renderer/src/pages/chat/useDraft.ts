import { useRef, useState } from 'react'
import type { ChatSession } from '@shared/types'
import { loadUnsent, loadUnsentFiles, saveUnsentFiles, takeDraft, useUnsentDraftSync } from '@/lib/drafts'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { useThreads } from '@/lib/threads'
import { useAutoGrow } from '@/lib/visibility'
import { MAX_ATTACHMENTS, pickFiles, readAttachments, restorePending, type Pending } from './Attachments'

const release = (files: Pending[]) => files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview))

export function useDraft(session: ChatSession) {
  const id = session.id
  const setDraftPresent = useThreads((s) => s.setDraftPresent)
  const [draft, setDraft] = useState(() => loadUnsent(id))
  const [attachments, setAttachments] = useState<Pending[]>([])
  const textarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const filesLoaded = useRef(false)

  useSyncEffect(() => {
    const text = takeDraft(id)
    if (text) setDraft(text)
    if (!isMobile && !document.activeElement?.closest('[aria-haspopup][aria-expanded=true], [role=menu]')) textarea.current?.focus()
  }, [id])
  useUnsentDraftSync(id, draft, attachments.length > 0, setDraftPresent)
  useSyncEffect(() => {
    let cancelled = false
    filesLoaded.current = false
    void loadUnsentFiles(id).then((files) => {
      if (cancelled) return
      if (files.length) setAttachments((cur) => [...files.map(restorePending), ...cur])
      filesLoaded.current = true
    })
    return () => {
      cancelled = true
    }
  }, [id])
  useSyncEffect(() => {
    if (filesLoaded.current) void saveUnsentFiles(id, attachments)
  }, [attachments, id])

  useAutoGrow(textarea, draft, 220)

  const focus = () => textarea.current?.focus()
  const attach = async (files: File[]) => {
    if (!files.length) return
    const room = MAX_ATTACHMENTS - attachments.length
    if (room <= 0) return void useApp.getState().toast(`Attach up to ${MAX_ATTACHMENTS} files at a time`, 'error')
    const { ok, errors } = await readAttachments(files.slice(0, room))
    if (files.length > room) errors.push(`Only the first ${room} file${room > 1 ? 's were' : ' was'} added (${MAX_ATTACHMENTS} at most)`)
    setAttachments((cur) => [...cur, ...ok])
    if (errors.length) useApp.getState().toast(errors.join(' · '), 'error')
    focus()
  }

  return {
    draft,
    setDraft,
    attachments,
    textarea,
    fileInput,
    focus,
    attach,
    pick: async () => (isMobile ? fileInput.current?.click() : attach((await attempt(pickFiles)) ?? [])),
    unattach: (key: string) =>
      setAttachments((cur) => {
        release(cur.filter((a) => a.key === key))
        return cur.filter((a) => a.key !== key)
      }),
    clear: () => {
      setDraft('')
      setAttachments([])
    },
    restore: (text: string, files: Pending[]) => {
      setDraft((d) => d || text)
      setAttachments(files)
    },
    release,
    append: (text: string, gap = '\n') => {
      setDraft((d) => (d.trim() ? `${d}${gap}${text}` : text))
      focus()
    },
    write: (text: string) => {
      setDraft(text)
      requestAnimationFrame(() => {
        focus()
        textarea.current?.setSelectionRange(text.length, text.length)
      })
    }
  }
}

export type DraftState = ReturnType<typeof useDraft>
