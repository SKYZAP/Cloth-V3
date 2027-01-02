import type { ChatAttachment } from '@shared/types'
import type { SpecDoc } from './specs'

export type LinkState = 'none' | 'connecting' | 'online' | 'offline' | 'unpaired'

export interface Link {
  state: LinkState
  version: string | null
  own: boolean
  error: string | null
}

export interface EditorRef {
  uri: string
  path: string
  label: string
  from: number
  to: number
}

export interface EditorState {
  folder: { name: string; path: string } | null
  outOfReach: boolean
  open: EditorRef | null
}

export interface Ask {
  text: string
  attachments: ChatAttachment[]
  agent?: 'reviewer'
  fresh: boolean
  send: boolean
}

export type Act =
  | { do: 'openDiff'; root: string | null; path: string; diffs: string[]; stage: 'proposed' | 'done' }
  | { do: 'openFile'; root: string | null; path: string; line?: number }
  | { do: 'openSwatch'; id: string; title: string }
  | { do: 'specDocs'; chat: string; slug: string }
  | { do: 'openSpec'; chat: string; slug: string; doc: SpecDoc }
  | { do: 'pickFiles' }
  | { do: 'attach'; ref: EditorRef }
  | { do: 'confirm'; message: string; detail: string; action: string }
  | { do: 'copy'; text: string }
  | { do: 'pair'; code: string }
  | { do: 'useOwn' }
  | { do: 'disconnect' }
  | { do: 'retry' }
  | { do: 'addModels' }
  | { do: 'copyFromApp' }
  | { do: 'signIn'; id: string }
  | { do: 'pickDefaultModel' }
  | { do: 'checkModels'; id: string }
  | { do: 'changeKey'; id: string }
  | { do: 'removeModels'; id: string }

export type FromPanel = { t: 'ready' } | { t: 'call'; id: number; path: string; args: unknown[] } | { t: 'act'; id: number; act: Act }

export type ToPanel =
  | { t: 'result'; id: number; ok: true; value: unknown }
  | { t: 'result'; id: number; ok: false; error: string }
  | { t: 'event'; channel: string; payload: unknown }
  | { t: 'link'; link: Link }
  | { t: 'editor'; editor: EditorState }
  | { t: 'ask'; ask: Ask }
  | { t: 'new'; build?: boolean }
  | { t: 'open'; chat: string }
  | { t: 'document'; title: string; text: string }
