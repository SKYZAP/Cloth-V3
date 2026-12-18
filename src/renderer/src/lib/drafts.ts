import { useEffect, useRef } from 'react'
import { warn } from '@shared/failures'
import { remember } from './prefs'

const key = (sessionId: string) => `cloth.draft.${sessionId}`

export function leaveDraft(sessionId: string, text: string): void {
  remember(key(sessionId), text)
}

export function takeDraft(sessionId: string): string | null {
  try {
    const text = localStorage.getItem(key(sessionId))
    if (text !== null) localStorage.removeItem(key(sessionId))
    return text
  } catch {
    return null
  }
}

const unsentKey = (sessionId: string) => `cloth.unsent.${sessionId}`

export function saveUnsent(sessionId: string, text: string): void {
  if (text.trim()) remember(unsentKey(sessionId), text)
  else localStorage.removeItem(unsentKey(sessionId))
}

export function loadUnsent(sessionId: string): string {
  try {
    return localStorage.getItem(unsentKey(sessionId)) ?? ''
  } catch {
    return ''
  }
}

export function forgetUnsent(sessionId: string): void {
  saveUnsent(sessionId, '')
}

export interface UnsentFile {
  name: string
  mimeType: string
  data: string
  size: number
}

const FILES_DB = 'cloth-unsent'
const FILES_STORE = 'files'

function filesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FILES_DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(FILES_STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function filesTx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await filesDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(FILES_STORE, mode).objectStore(FILES_STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

export async function saveUnsentFiles(sessionId: string, files: UnsentFile[]): Promise<void> {
  try {
    const keep = files.map(({ name, mimeType, data, size }) => ({ name, mimeType, data, size }))
    await filesTx<unknown>('readwrite', (s) => (keep.length ? s.put(keep, sessionId) : s.delete(sessionId)) as IDBRequest<unknown>)
  } catch (err) {
    warn('saving the draft attachments', err)
  }
}

export async function loadUnsentFiles(sessionId: string): Promise<UnsentFile[]> {
  try {
    const got = await filesTx<UnsentFile[] | undefined>('readonly', (s) => s.get(sessionId))
    return Array.isArray(got) ? got : []
  } catch {
    return []
  }
}

export function useUnsentDraftSync(
  sessionId: string,
  draft: string,
  hasAttachments: boolean,
  onPresence?: (sessionId: string, present: boolean) => void
): void {
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  useEffect(() => {
    onPresence?.(sessionId, draft.trim().length > 0 || hasAttachments)
  }, [sessionId, draft, hasAttachments, onPresence])
  useEffect(() => {
    const t = setTimeout(() => saveUnsent(sessionId, draft), 300)
    return () => clearTimeout(t)
  }, [draft, sessionId])
  useEffect(() => {
    const id = sessionId
    const flush = () => saveUnsent(id, latestDraft.current)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [sessionId])
}
