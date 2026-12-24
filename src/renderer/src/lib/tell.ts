import { api } from './api'

export async function tellChat(sessionId: string, text: string): Promise<void> {
  if ((await api.chat.running()).includes(sessionId)) {
    try {
      await api.chat.nudge(sessionId, { text, skills: [], agents: [], attachments: [] })
      return
    } catch (err) {
      if (!/isn't running/i.test(err instanceof Error ? err.message : String(err))) throw err
    }
  }
  await api.chat.send(sessionId, text)
}
