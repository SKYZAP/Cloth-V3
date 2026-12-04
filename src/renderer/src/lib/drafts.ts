/*
 * A message one page starts for a chat another page opens (Boards' "Open in chat"): it waits in local
 * storage until that chat shows, then lands in its message box for the user to edit and send.
 */

const key = (sessionId: string) => `cloth.draft.${sessionId}`

export function leaveDraft(sessionId: string, text: string): void {
  try {
    localStorage.setItem(key(sessionId), text)
  } catch {
    /* storage unavailable: the chat opens empty */
  }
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

/*
 * What you've typed in a chat's message box and not sent: kept per chat, so it's still there when you come back to
 * the chat (or restart Cloth). Sending, or clearing the box, forgets it.
 */
const unsentKey = (sessionId: string) => `cloth.unsent.${sessionId}`

export function saveUnsent(sessionId: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(unsentKey(sessionId), text)
    else localStorage.removeItem(unsentKey(sessionId))
  } catch {
    /* storage unavailable: the box isn't kept */
  }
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

/*
 * Files attached in a chat's message box and not sent: kept per chat beside the unsent text, in IndexedDB (images are
 * too big for local storage). Sending, or removing them, forgets them.
 */
export interface UnsentFile {
  name: string
  mimeType: string
  /** Base64, as the composer holds it. */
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
  } catch {
    /* storage unavailable: the files aren't kept */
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
