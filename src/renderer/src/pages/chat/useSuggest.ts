import { useMemo, useState, type KeyboardEvent } from 'react'
import type { Agent, ChatSession, Skill } from '@shared/types'
import { warned } from '@shared/failures'
import { matchCommands, type SlashCommand } from '@shared/slash'
import { api, useEvent } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import type { MentionItem, SlashItem } from './Menus'
import { agentSlug, invokedSkills, mentionAt, mentionedAgents, slashAt, unknownSkills } from './slash'
import type { DraftState } from './useDraft'

type At = { query: string; start: number; end: number }
export type RunnableCommand = SlashCommand & { run(): void }

const GIT_MENTIONS = [
  { label: 'git:diff', description: 'Review the uncommitted changes', insert: 'Please inspect the current uncommitted `git diff` in this workspace. ' },
  { label: 'git:staged', description: 'Review the staged changes', insert: 'Please inspect the currently staged changes (`git diff --cached`). ' },
  { label: 'git:branch', description: 'Compare this branch with its base', insert: 'Please inspect the commits and diff on the current git branch. ' }
]

export function useSuggest({ session, box, commands, onUpdate }: { session: ChatSession; box: DraftState; commands: RunnableCommand[]; onUpdate(p: Partial<ChatSession>): Promise<void> }) {
  const { draft, setDraft, textarea } = box
  const collections = useApp((s) => s.collections)
  const [skills, setSkills] = useState<Skill[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [slash, setSlash] = useState<At | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [mention, setMention] = useState<At | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [files, setFiles] = useState<string[]>([])

  const loadSkills = () => void api.skills.list().then(setSkills).catch(warned('listing skills'))
  const loadAgents = () => void api.agents.list().then(setAgents).catch(warned('listing agents'))
  useSyncEffect(() => {
    loadSkills()
    loadAgents()
  }, [])
  useEvent('agents', (e) => e.type === 'changed' && loadAgents())

  const known = useMemo(() => new Set(skills.map((sk) => sk.name)), [skills])
  const inline = useMemo(() => invokedSkills(draft, known), [draft, known])
  const taggable = useMemo(() => agents.filter((a) => a.id !== session.agentId), [agents, session.agentId])
  const agentsBySlug = useMemo(() => new Map(taggable.map((a) => [agentSlug(a.name), a.name] as const)), [taggable])
  const slugs = useMemo(() => new Set(agentsBySlug.keys()), [agentsBySlug])
  const tagged = useMemo(() => mentionedAgents(draft, slugs), [draft, slugs])

  const slashItems = useMemo<SlashItem[]>(() => {
    if (!slash) return []
    const q = slash.query.toLowerCase()
    const found = skills
      .filter((sk) => (sk.name === q || !inline.includes(sk.name)) && (!q || sk.name.includes(q) || sk.description.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 8)
    return [...matchCommands(q, commands).map((cmd) => ({ kind: 'cmd' as const, cmd })), ...found.map((skill) => ({ kind: 'skill' as const, skill }))]
  }, [slash, commands, skills, inline])
  const unknown = useMemo(() => (slash || !skills.length ? [] : unknownSkills(draft, new Set([...known, ...commands.map((c) => c.name)]))), [slash, skills.length, draft, known, commands])

  useSyncEffect(() => {
    if (!mention || !session.workspace) return setFiles([])
    let live = true
    void api.panel
      .searchFiles(session.id, mention.query, true)
      .then((found) => live && setFiles(found.slice(0, 8)))
      .catch(() => live && setFiles([]))
    return () => {
      live = false
    }
  }, [mention, session.id, session.workspace])

  const mentionItems = useMemo<MentionItem[]>(() => {
    if (!mention) return []
    const q = mention.query.toLowerCase()
    const items: MentionItem[] = []
    if (session.workspace) {
      for (const g of GIT_MENTIONS) if (!q || g.label.includes(q) || g.description.toLowerCase().includes(q)) items.push({ kind: 'git', ...g })
      for (const path of files) items.push(path.endsWith('/') ? { kind: 'folder', path } : { kind: 'file', path })
    }
    if (!session.privateChat && (!q || 'url'.includes(q) || 'web'.includes(q) || 'fetch'.includes(q))) items.push({ kind: 'url', label: 'url', description: 'Fetch a web page and use it' })
    for (const col of collections) {
      const slug = col.name.toLowerCase()
      if (!q || `knowledge:${slug}`.includes(q) || slug.includes(q) || 'knowledge'.startsWith(q)) items.push({ kind: 'knowledge', id: col.id, name: col.name, docs: col.docCount })
    }
    const matched = taggable
      .map((agent) => ({ agent, slug: agentSlug(agent.name) }))
      .filter(({ agent, slug }) => (slug === q || !tagged.includes(slug)) && (!q || slug.includes(q) || agent.name.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.slug.startsWith(q)) - Number(a.slug.startsWith(q)) || a.agent.name.localeCompare(b.agent.name))
      .slice(0, 6)
    return [...items, ...matched.map((m) => ({ kind: 'agent' as const, ...m }))]
  }, [mention, session.workspace, session.privateChat, files, collections, taggable, tagged])

  const close = () => {
    setSlash(null)
    setMention(null)
  }
  const detect = (value: string, caret: number) => {
    setMention(mentionAt(value, caret))
    setMentionIndex(0)
    const at = slashAt(value, caret)
    if (at && !slash) loadSkills()
    setSlash(at)
    setSlashIndex(0)
  }
  const put = (at: At, insert: string) => {
    const head = `${draft.slice(0, at.start)}${insert}`
    setDraft(head + draft.slice(at.end).replace(/^\s/, ''))
    close()
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(head.length, head.length)
    })
  }
  const start = (sign: '/' | '@') => {
    const next = `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${sign}`
    setDraft(next)
    detect(next, next.length)
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(next.length, next.length)
    })
  }

  const pickSlash = (item: SlashItem) => {
    if (!slash) return
    if (item.kind === 'skill') return put(slash, `/${item.skill.name} `)
    put(slash, '')
    item.cmd.run()
  }
  const pickMention = (item: MentionItem) => {
    if (!mention) return
    if (item.kind === 'agent') return put(mention, `@${item.slug} `)
    if (item.kind === 'file' || item.kind === 'folder') return put(mention, `\`${item.path}\` `)
    if (item.kind === 'git') return put(mention, item.insert)
    if (item.kind === 'url') return put(mention, 'Fetch and reference https://')
    if (!session.knowledgeEnabled || (session.collectionIds.length && !session.collectionIds.includes(item.id))) {
      void onUpdate({ knowledgeEnabled: true, collectionIds: session.collectionIds.length ? [...new Set([...session.collectionIds, item.id])] : [] })
    }
    put(mention, `Search the "${item.name}" knowledge collection for context. `)
  }

  const onKey = (e: KeyboardEvent): boolean => {
    const open = mention ? { n: mentionItems.length, move: setMentionIndex, pick: () => pickMention(mentionItems[Math.min(mentionIndex, mentionItems.length - 1)]) } : slash ? { n: slashItems.length, move: setSlashIndex, pick: () => pickSlash(slashItems[Math.min(slashIndex, slashItems.length - 1)]) } : null
    if (!open) return false
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return true
    }
    if (!open.n) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      open.move((i) => (i + (e.key === 'ArrowDown' ? 1 : open.n - 1)) % open.n)
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault()
      open.pick()
      return true
    }
    return false
  }

  return {
    skills,
    agents,
    taggable,
    known,
    agentsBySlug,
    marked: inline.length > 0 || tagged.length > 0,
    unknown,
    slash,
    slashItems,
    slashIndex,
    setSlashIndex,
    pickSlash,
    mention,
    mentionItems,
    mentionIndex,
    setMentionIndex,
    pickMention,
    close,
    detect,
    start,
    onKey,
    onSelect: (el: HTMLTextAreaElement) => {
      const moved = (at: At) => el.selectionStart < at.start || el.selectionStart !== el.selectionEnd
      if (slash && moved(slash)) setSlash(null)
      if (mention && moved(mention)) setMention(null)
    },
    namesIn: (text: string) => ({ skills: invokedSkills(text, known), agents: mentionedAgents(text, slugs).map((slug) => agentsBySlug.get(slug)!) })
  }
}

export type SuggestState = ReturnType<typeof useSuggest>
