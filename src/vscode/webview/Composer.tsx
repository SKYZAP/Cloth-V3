import { useMemo, useState, type KeyboardEvent } from 'react'
import { agentSlug, mentionAt } from '@shared/mention'
import { slashAt } from '@shared/slash'
import type { ChatAttachment, Permissions } from '@shared/types'
import { ACCESS_LEVELS, chatModeInfo } from '@/lib/permissions'
import { act } from './lib/host'
import { useAutosize } from './lib/hooks'
import { agentOf, attach, attempt, compact, delegates, detach, isRunning, modelOf, newChat, onFocusComposer, permissionsOf, send, setDraft, setModel, setPermissions, show, stop, undo, useCloth } from './lib/store'
import { tracesOf } from './lib/turns'
import { Dropdown, Icon, IconButton, MenuList, StopIcon, type MenuItem } from './ui'

const MAX_HEIGHT = 220
const MAX_FILES = 10

const MODES: { id: Permissions; name: string; sub: string }[] = [...ACCESS_LEVELS, { ...chatModeInfo('plan'), id: 'plan' }]

function undoLast(): void {
  const last = useCloth.getState().messages.flatMap(tracesOf).findLast((t) => t.changes?.some((c) => !c.undone))
  if (last) void undo([last.id])
  else useCloth.setState({ notice: 'No file change to undo in this chat' })
}

const COMMANDS = [
  { name: 'plan', hint: 'Look first and write a plan. Changes nothing', run: () => void setPermissions('plan') },
  { name: 'undo', hint: 'Undo the last file change', run: undoLast },
  { name: 'compact', hint: 'Shorten earlier messages to free up space', run: () => void compact() },
  { name: 'new', hint: 'Start a new chat', run: () => newChat() }
]

export function Composer() {
  const s = useCloth()
  const [caret, setCaret] = useState(0)
  const [at, setAt] = useState(0)
  const [shut, setShut] = useState<string | null>(null)
  const box = useAutosize(s.draft, MAX_HEIGHT)
  onFocusComposer(() => requestAnimationFrame(() => box.current?.focus()))
  const running = isRunning(s)
  const agent = agentOf(s)
  const model = modelOf(s)
  const permissions = permissionsOf(s)
  const text = s.draft
  const empty = !text.trim() && !s.files.length
  const mention = mentionAt(text, caret)
  const slash = mention ? null : slashAt(text, caret)
  const token = mention ?? slash

  const put = (insert: string) => {
    if (!token) return
    const next = `${text.slice(0, token.start)}${insert}${text.slice(token.end).replace(/^\s/, insert ? '' : ' ')}`
    const to = token.start + insert.length
    setDraft(next)
    setCaret(to)
    setAt(0)
    requestAnimationFrame(() => box.current?.setSelectionRange(to, to))
  }
  const items: MenuItem[] = useMemo(() => {
    if (mention)
      return delegates(s)
        .filter((a) => agentSlug(a.name).includes(mention.query))
        .map((a) => ({ key: a.id, name: `@${agentSlug(a.name)}`, hint: a.purpose, face: a, pick: () => put(`@${agentSlug(a.name)} `) }))
    if (!slash) return []
    const commands = slash.start === 0 ? COMMANDS.filter((c) => c.name.includes(slash.query)).map((c) => ({ key: c.name, name: `/${c.name}`, hint: c.hint, pick: () => (put(''), c.run()) })) : []
    const skills = s.skills.filter((k) => k.name.toLowerCase().includes(slash.query)).map((k) => ({ key: `skill:${k.name}`, name: `/${k.name}`, hint: k.description, pick: () => put(`/${k.name} `) }))
    return [...commands, ...skills].slice(0, 40)
  }, [text, caret, s.agents, s.skills, s.chatId, s.chats])
  const open = !!token && items.length > 0 && shut !== text
  const picked = Math.min(at, items.length - 1)

  const models: MenuItem[] = s.providers
    .filter((p) => p.enabled)
    .flatMap((p) => p.models.filter((m) => !m.embedding && !m.image).map((m) => ({ key: `${p.id}/${m.id}`, name: m.name || m.id, hint: p.local ? `${p.name}, on this computer` : p.name, on: model?.providerId === p.id && model.modelId === m.id, pick: () => void setModel({ providerId: p.id, modelId: m.id }) })))
  const modelName = models.find((m) => m.on)?.name ?? (model ? `${model.modelId} (unavailable)` : models.length ? 'Pick a model' : 'No models yet')

  const submit = () => {
    if (!empty) void send()
  }
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if (open) {
      if (e.key === 'ArrowDown') setAt((picked + 1) % items.length)
      else if (e.key === 'ArrowUp') setAt((picked + items.length - 1) % items.length)
      else if (e.key === 'Enter' || e.key === 'Tab') items[picked].pick()
      else if (e.key === 'Escape') setShut(text)
      else return
      return e.preventDefault()
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }
  const waiting = s.approvals.some((a) => a.sessionId === s.chatId) || s.questions.some((q) => q.sessionId === s.chatId)
  const hint = running ? (waiting ? 'Answer, or say what to do instead' : 'Add something while it works') : `Ask ${agent?.name ?? 'Cloth'}. @ for agents, / for skills`
  const ref = s.editor.open
  const refAdded = !!ref && s.files.some((f) => f.name === `${ref.path.split(/[\\/]/).at(-1)}:${ref.from === ref.to ? ref.from : `${ref.from}-${ref.to}`}`)

  return (
    <div className="composer">
      {s.notice && (
        <div className="notice" role="alert">
          <span>{s.notice}</span>
          <IconButton icon="close" label="Hide this message" onClick={() => useCloth.setState({ notice: null })} />
        </div>
      )}
      {open && (
        <div className="popover up">
          <MenuList id="suggest" items={items} at={picked} label={mention ? 'Agents' : 'Commands and skills'} onHover={setAt} />
        </div>
      )}
      <div className="box">
        <div className="chips">
          {s.files.map((f) => (
            <FileChip key={f.name} file={f} />
          ))}
          {ref && !refAdded && !s.editor.outOfReach && s.files.length < MAX_FILES && (
            <button type="button" className="chip add" title={`Attach ${ref.path}`} onClick={() => void attach(() => act<ChatAttachment>({ do: 'attach', ref }))}>
              <Icon name="plus" size={12} />
              <code>{ref.label}</code>
            </button>
          )}
        </div>
        <textarea
          ref={box}
          rows={2}
          aria-label="Message"
          role="combobox"
          aria-expanded={open}
          aria-controls="suggest"
          aria-activedescendant={open ? `suggest-${picked}` : undefined}
          placeholder={hint}
          value={text}
          onChange={(e) => (setDraft(e.target.value), setCaret(e.target.selectionStart), setAt(0), setShut(null))}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={key}
        />
        <div className="bar">
          <IconButton icon="clip" label="Attach files" onClick={() => void attach(() => act<ChatAttachment[]>({ do: 'pickFiles' }))} />
          <Dropdown up label="How Cloth works" button={MODES.find((m) => m.id === permissions)?.name} items={MODES.map((m) => ({ key: m.id, name: m.name, hint: m.sub, on: m.id === permissions, pick: () => void setPermissions(m.id) }))} />
          <Dropdown up className="shrink" label="Model" search="Find a model" button={<span className="clip">{modelName}</span>} items={models} footer={s.link?.own ? { name: models.length ? 'Manage models' : 'Add models', pick: () => (models.length ? show('models') : void attempt(() => act({ do: 'addModels' }))) } : undefined} />
          <span className="grow" />
          {running && (
            <button type="button" className="round secondary" aria-label="Stop" title="Stop" onClick={stop}>
              <StopIcon />
            </button>
          )}
          {(!running || !empty) && (
            <button type="button" className="round primary" aria-label="Send" title="Send" disabled={empty || s.sending} onClick={submit}>
              <Icon name="send" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function FileChip({ file }: { file: ChatAttachment }) {
  return (
    <span className="chip">
      <Icon name={file.mimeType.startsWith('image/') ? 'image' : 'file'} size={13} />
      <code>{file.name}</code>
      <button type="button" aria-label={`Remove ${file.name}`} title="Remove" onClick={() => detach(file)}>
        <Icon name="close" size={12} />
      </button>
    </span>
  )
}
