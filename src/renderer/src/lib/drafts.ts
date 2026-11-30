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
