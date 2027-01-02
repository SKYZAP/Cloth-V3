import { create } from 'zustand'
import { errorMessage, warned } from '@shared/failures'
import { agentSlug, mentionedAgents } from '@shared/mention'
import { invokedSkills } from '@shared/slash'
import type { Agent, ChatAttachment, ChatEvent, ChatSession, ModelRef, PendingApproval, PendingNudge, PendingQuestion, Permissions, UiMessage } from '@shared/types'
import { accessOf } from '@/lib/permissions'
import { api, onEvent } from '@/lib/api'
import type { EditorProvider, EditorSettings } from '../../shared/calls'
import type { Ask, EditorState, Link } from '../../shared/messages'
import { flowOf, wayIn } from './build'
import { act, keep, kept, onPush, ready } from './host'

export type Screen = 'talk' | 'chats' | 'agents' | 'new-agent' | 'agent' | 'models'

export interface SkillInfo {
  name: string
  description: string
}

interface State {
  link: Link | null
  editor: EditorState
  loaded: boolean
  screen: Screen
  editing: Agent | null
  chats: ChatSession[]
  agents: Agent[]
  skills: SkillInfo[]
  providers: EditorProvider[]
  defaults: EditorSettings
  chatId: string | null
  next: { agentId: string | null; permissions: Permissions | null; model: ModelRef | null }
  messages: UiMessage[]
  loading: boolean
  running: ReadonlySet<string>
  approvals: PendingApproval[]
  questions: PendingQuestion[]
  nudges: PendingNudge[]
  compacting: boolean
  building: boolean
  draft: string
  files: ChatAttachment[]
  sending: boolean
  notice: string | null
}

const blank = { agentId: null, permissions: null, model: null }

export const useCloth = create<State>(() => ({
  link: null,
  editor: { folder: null, outOfReach: false, open: null },
  loaded: false,
  screen: 'talk',
  editing: null,
  chats: [],
  agents: [],
  skills: [],
  providers: [],
  defaults: { defaultModel: null, defaultPermissions: 'manual', buildAutonomous: false },
  chatId: kept().chatId,
  next: blank,
  messages: [],
  loading: false,
  running: new Set(),
  approvals: [],
  questions: [],
  nudges: [],
  compacting: false,
  building: false,
  draft: kept().draft,
  files: [],
  sending: false,
  notice: null
}))

const { getState: get, setState: set } = useCloth

const save = () => keep({ chatId: get().chatId, draft: get().draft })

export const say = (notice: string | null) => set({ notice })

export async function attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    const value = await run()
    set({ notice: null })
    return value
  } catch (err) {
    set({ notice: errorMessage(err) })
    return undefined
  }
}

export const chatOf = (s: State): ChatSession | null => s.chats.find((c) => c.id === s.chatId) ?? null
export const agentOf = (s: State): Agent | null => s.agents.find((a) => a.id === (chatOf(s)?.agentId ?? (s.chatId ? null : s.next.agentId))) ?? null
export const modelOf = (s: State): ModelRef | null => chatOf(s)?.model ?? s.next.model ?? agentOf(s)?.model ?? s.defaults.defaultModel
export const canChat = (p: EditorProvider): boolean => p.enabled && p.models.some((m) => !m.embedding && !m.image)
export const permissionsOf = (s: State): Permissions => chatOf(s)?.permissions ?? s.next.permissions ?? s.defaults.defaultPermissions
export const isRunning = (s: State): boolean => !!s.chatId && s.running.has(s.chatId)

async function loadAttention(): Promise<void> {
  const { approvals, questions } = await api.chat.allAttention()
  set({ approvals, questions })
}

const loadChats = async () => set({ chats: await api.chat.list() })

let chatsTimer: ReturnType<typeof setTimeout> | null = null
function refreshChats(): void {
  chatsTimer ??= setTimeout(() => {
    chatsTimer = null
    void loadChats().catch(warned('loading the chats'))
  }, 200)
}

async function loadMessages(id: string): Promise<void> {
  const [messages, nudges] = await Promise.all([api.chat.messages(id), api.chat.nudges(id)])
  if (get().chatId === id) set({ messages, nudges, loading: false })
}

async function loadAll(): Promise<void> {
  const [chats, agents, skills, providers, defaults, running, attention] = await Promise.all([
    api.chat.list(),
    api.agents.list(),
    api.skills.list(),
    api.providers.list(),
    api.settings.get(),
    api.chat.running(),
    api.chat.allAttention()
  ])
  const chatId = chats.some((c) => c.id === get().chatId) ? get().chatId : null
  set({ chats, agents, skills, providers, defaults, running: new Set(running), ...attention, chatId, loaded: true })
  if (chatId) await loadMessages(chatId)
}

export function openChat(id: string): void {
  if (get().chatId !== id) set({ messages: [], nudges: [], loading: true, compacting: false, building: false })
  set({ chatId: id, screen: 'talk', notice: null })
  save()
  void attempt(() => loadMessages(id)).then(() => set({ loading: false }))
}

export function newChat(agentId: string | null = null): void {
  set({ chatId: null, screen: 'talk', messages: [], nudges: [], loading: false, compacting: false, building: false, notice: null, next: { ...blank, agentId } })
  save()
}

export const show = (screen: Screen, editing: Agent | null = null) => set({ screen, editing, notice: null })

export function setDraft(draft: string): void {
  set({ draft })
  save()
}

export async function setAgent(agentId: string | null): Promise<void> {
  const { chatId } = get()
  if (!chatId) return set((s) => ({ next: { ...s.next, agentId } }))
  if (await attempt(() => api.chat.useAgent(chatId, agentId))) await loadChats()
}

async function patchChat(patch: { permissions?: Permissions; model?: ModelRef }): Promise<void> {
  const { chatId } = get()
  if (!chatId) return set((s) => ({ next: { ...s.next, ...patch } }))
  if (await attempt(() => api.chat.update(chatId, patch))) await loadChats()
}

export const setModel = (model: ModelRef) => patchChat({ model })
export const setPermissions = (permissions: Permissions) => patchChat({ permissions })

async function startChat(): Promise<string> {
  const { agentId, model, permissions } = get().next
  let chat = await api.chat.create({ ...(model ? { model } : {}), ...(permissions ? { permissions } : {}) })
  if (agentId) {
    chat = await api.chat.useAgent(chat.id, agentId)
    if (permissions || model) chat = await api.chat.update(chat.id, { ...(model ? { model } : {}), ...(permissions ? { permissions } : {}) })
  }
  set((s) => ({ chatId: chat.id, chats: [chat, ...s.chats], next: blank }))
  save()
  return chat.id
}

const putChat = (chat: ChatSession) => set((s) => ({ chats: s.chats.map((c) => (c.id === chat.id ? chat : c)) }))

export const runsAlone = (s: State): boolean => (flowOf(chatOf(s)) ? !!flowOf(chatOf(s))?.autonomous : s.defaults.buildAutonomous)

function whyNoBuild(s: State): string | null {
  const chat = chatOf(s)
  if (flowOf(chat)) return 'This chat is building already. Leave Build first to change that'
  if (isRunning(s)) return 'Wait for this reply to finish, or stop it, then start the build'
  if (chat?.openspec && chat.openspec.step !== 'done') return 'This chat follows OpenSpec. Start a new chat to build'
  if (chat ? chat.workspace : s.editor.folder && !s.editor.outOfReach) return null
  return s.editor.outOfReach ? 'This folder is on another computer, so Cloth can’t build in it' : s.editor.folder ? 'This chat has no folder. Start a new chat to build' : 'Open a folder first. Build works on its files'
}

export function armBuild(): boolean {
  const why = whyNoBuild(get())
  set({ building: !why, notice: why })
  if (!why) focusComposer()
  return !why
}

export async function leaveBuild(): Promise<void> {
  const chat = chatOf(get())
  set({ building: false })
  if (!chat || !flowOf(chat)) return
  if (isRunning(get())) await attempt(() => api.chat.abort(chat.id))
  const left = await attempt(() => api.chat.stopWorkflow(chat.id))
  if (left) putChat(left)
}

export async function stopForApprovals(on: boolean): Promise<void> {
  const chat = chatOf(get())
  await attempt(async () => {
    if (chat && flowOf(chat)) putChat(await api.chat.setWorkflowAutonomous(chat.id, !on))
    const { buildAutonomous } = await api.settings.update({ buildAutonomous: !on })
    set((s) => ({ defaults: { ...s.defaults, buildAutonomous } }))
  })
}

export async function approveStage(): Promise<void> {
  const chat = chatOf(get())
  const next = chat && (await attempt(() => api.chat.advanceWorkflow(chat.id)))
  if (next) putChat(next)
}

export async function reply(text: string): Promise<void> {
  const { chatId } = get()
  if (chatId) await attempt(() => api.chat.send(chatId, text))
}

export const delegates = (s: State): Agent[] => s.agents.filter((a) => a.id !== agentOf(s)?.id)

function namesIn(text: string): { skills: string[]; agents: string[] } {
  const s = get()
  const bySlug = new Map(delegates(s).map((a) => [agentSlug(a.name), a.name]))
  return {
    skills: invokedSkills(text, new Set(s.skills.map((k) => k.name.toLowerCase()))),
    agents: mentionedAgents(text, new Set(bySlug.keys())).map((slug) => bySlug.get(slug)!)
  }
}

export async function send(raw = get().draft, files = get().files): Promise<void> {
  const text = raw.trim()
  if ((!text && !files.length) || get().sending) return
  const { chatId } = get()
  const running = isRunning(get())
  set({ sending: true })
  const sent = await attempt(async () => {
    if (running && chatId) {
      const question = get().questions.find((q) => q.sessionId === chatId)
      const waiting = get().approvals.filter((a) => a.sessionId === chatId)
      if (question && !files.length) await api.chat.answerQuestion(question.id, text)
      else if (waiting.length && !files.length) await Promise.all(waiting.map((a) => api.chat.resolveApproval(a.id, 'deny', text)))
      else await api.chat.nudge(chatId, { text, ...namesIn(text), attachments: files })
      return true
    }
    const way = wayIn(text)
    if (way && flowOf(chatOf(get()))) throw new Error('Leave Build first, then change the way of working')
    if (way?.name === 'plan') await setPermissions('plan')
    if (way?.name === 'build' && !armBuild()) return false
    const said = way ? way.rest : text
    if (!said && !files.length) return true
    const building = get().building
    if (building && files.length) throw new Error('Build starts from text. Remove the attached files, then send')
    if (!modelOf(get())) throw new Error(get().link?.own && !get().providers.some(canChat) ? 'Add a model first' : 'Pick a model first')
    const names = namesIn(said)
    const id = get().chatId ?? (await startChat())
    if (building) {
      putChat(await api.chat.startWorkflow(id, said))
      set({ building: false })
      return true
    }
    await api.chat.send(id, said, names.skills, files, names.agents)
    return true
  })
  set({ sending: false })
  if (!sent) return
  set((s) => ({ files: s.files.filter((f) => !files.includes(f)) }))
  if (get().draft === raw) setDraft('')
}

export const stop = () => void attempt(() => api.chat.abort(get().chatId!))

export async function decide(approval: PendingApproval, decision: 'allow' | 'deny' | 'always' | 'safe'): Promise<void> {
  await attempt(() => api.chat.resolveApproval(approval.id, decision))
  if (decision === 'always') refreshChats()
}

export const answer = (q: PendingQuestion, text: string | null) => attempt(() => api.chat.answerQuestion(q.id, text))

export async function buildPlan(): Promise<void> {
  const chat = chatOf(get())
  if (chat && (await attempt(() => api.chat.approvePlan(chat.id, accessOf(chat))))) refreshChats()
}

export async function undo(toolCallIds: string[]): Promise<void> {
  const { chatId } = get()
  if (!chatId) return
  for (const id of toolCallIds) {
    try {
      set({ messages: await api.chat.undoChange(chatId, id), notice: null })
    } catch (err) {
      if (!/has changed since/i.test(errorMessage(err))) return say(errorMessage(err))
      if (!(await act<boolean>({ do: 'confirm', message: 'This file has changed since Cloth edited it.', detail: 'Undoing puts back the version from before Cloth’s change, and drops the newer edits.', action: 'Undo anyway' }))) return
      const messages = await attempt(() => api.chat.undoChange(chatId, id, true))
      if (!messages) return
      set({ messages })
    }
  }
}

export async function compact(): Promise<void> {
  const { chatId } = get()
  const messages = chatId ? await attempt(() => api.chat.compact(chatId)) : undefined
  if (messages) set({ messages })
}

export async function attach(run: () => Promise<ChatAttachment | ChatAttachment[]>): Promise<void> {
  const added = await attempt(run)
  if (!added) return
  const list = Array.isArray(added) ? added : [added]
  set((s) => ({ files: [...s.files.filter((f) => !list.some((a) => a.name === f.name)), ...list] }))
}

export const detach = (file: ChatAttachment) => set((s) => ({ files: s.files.filter((f) => f !== file) }))

let focusComposer = () => {}
export const toComposer = () => focusComposer()
export const onFocusComposer = (run: () => void) => {
  focusComposer = run
}

async function take(ask: Ask): Promise<void> {
  if (ask.fresh) newChat(ask.agent ? (get().agents.find((a) => a.builtin === ask.agent)?.id ?? null) : null)
  else set({ screen: 'talk' })
  if (ask.send) return send(ask.text, ask.attachments)
  if (ask.attachments.length) await attach(async () => ask.attachments)
  if (ask.text) setDraft(ask.text)
  focusComposer()
}

let asked: Ask[] = []

const waiting = new Map<string, UiMessage>()
let frame = 0

function flush(): void {
  frame = 0
  const batch = [...waiting.values()]
  waiting.clear()
  set((s) => {
    const messages = s.messages.slice()
    for (const m of batch) {
      const i = messages.findIndex((x) => x.id === m.id)
      if (i < 0) messages.push(m)
      else messages[i] = m
    }
    return { messages }
  })
}

function dropWaiting(): void {
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  waiting.clear()
}

export function onChat(e: ChatEvent): void {
  const mine = e.sessionId === get().chatId
  if (e.type === 'start' || e.type === 'end') {
    set((s) => {
      const running = new Set(s.running)
      if (e.type === 'start') running.add(e.sessionId)
      else running.delete(e.sessionId)
      return { running }
    })
  }
  if (e.type === 'start' || e.type === 'end' || e.type === 'title' || e.type === 'setup') refreshChats()
  if (e.type === 'approval') set((s) => ({ approvals: [...s.approvals.filter((a) => a.id !== e.approval.id), e.approval] }))
  if (e.type === 'approval-done') set((s) => ({ approvals: s.approvals.filter((a) => a.id !== e.id) }))
  if (e.type === 'question') set((s) => ({ questions: [...s.questions.filter((q) => q.id !== e.question.id), e.question] }))
  if (e.type === 'question-done') set((s) => ({ questions: s.questions.filter((q) => q.id !== e.id) }))
  if (e.type === 'end') set((s) => ({ approvals: s.approvals.filter((a) => a.sessionId !== e.sessionId), questions: s.questions.filter((q) => q.sessionId !== e.sessionId) }))
  if (!mine) return
  if (e.type === 'message') {
    waiting.set(e.message.id, e.message)
    frame ||= requestAnimationFrame(flush)
  }
  if (e.type === 'nudges') {
    set({ nudges: e.pending })
    const back = e.returned?.map((n) => n.text).filter(Boolean)
    if (back?.length) setDraft([...back, get().draft].filter(Boolean).join('\n\n'))
  }
  if (e.type === 'compacting') set({ compacting: true })
  if (e.type === 'compacted') set({ compacting: false, ...(e.error ? { notice: `Couldn’t shorten this chat: ${e.error}` } : {}) })
  if (e.type === 'end' || e.type === 'compacted') {
    dropWaiting()
    void loadMessages(e.sessionId).catch(warned('loading the messages'))
  }
}

export function start(): void {
  onEvent('chat', onChat)
  onEvent('agents', (e) => {
    if (e.type === 'changed') void api.agents.list().then((agents) => set({ agents }), warned('loading the agents'))
  })
  onEvent('settings', () => void api.settings.get().then((defaults) => set({ defaults }), warned('loading the settings')))
  onEvent('providers', () => void api.providers.list().then((providers) => set({ providers }), warned('loading the models')))
  onPush((m) => {
    if (m.t === 'editor') set({ editor: m.editor })
    if (m.t === 'new') {
      newChat()
      if (m.build) set({ building: true })
      focusComposer()
    }
    if (m.t === 'open') {
      if (get().loaded) openChat(m.chat)
      else set({ chatId: m.chat })
    }
    if (m.t === 'ask') {
      if (get().loaded) void take(m.ask)
      else asked.push(m.ask)
    }
    if (m.t === 'link') {
      const was = get().link?.state
      set({ link: m.link })
      if (m.link.state === 'online' && was !== 'online')
        void loadAll().catch((err: unknown) => say(errorMessage(err))).then(() => {
          asked.splice(0).forEach((ask) => void take(ask))
          void loadAttention().catch(warned('loading what waits for you'))
        })
      if (m.link.state === 'none' || m.link.state === 'unpaired') {
        asked = []
        set({ loaded: false, building: false, chats: [], agents: [], messages: [], approvals: [], questions: [], running: new Set() })
      }
    }
  })
  ready()
}
