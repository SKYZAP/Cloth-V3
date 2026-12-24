import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { warn, warned } from '@shared/failures'
import type { ChatSession, Project } from '@shared/types'
import { api, onEvent, useEvent } from './api'
import { lruSet } from './cache'
import { useHarness } from './harness'

const gitInfoCache = new Map<string, { changes: number; branch: string | null; repo: boolean }>()

export function useSessionGitInfo(session: ChatSession): { changes: number; branch: string | null; repo: boolean; refresh: () => void } {
  const cached = gitInfoCache.get(session.id)
  const [info, setInfo] = useState<{ changes: number; branch: string | null; repo: boolean }>(() => cached ?? { changes: 0, branch: session.worktree?.branch ?? null, repo: !!session.worktree })
  const hasFolder = !!session.workspace || !!session.container
  const loadGit = useRef<() => void>(() => undefined)

  useEffect(() => {
    const initial = hasFolder ? (gitInfoCache.get(session.id) ?? { changes: 0, branch: session.worktree?.branch ?? null, repo: !!session.worktree }) : { changes: 0, branch: null, repo: false }
    setInfo(initial)
    if (!hasFolder) {
      useHarness.getState().setGitChanges(session.id, 0)
      return
    }
    let live = true
    loadGit.current = () => {
      if (document.hidden) return
      void api.panel.gitStatus(session.id).then(
        (s) => {
          const next = { changes: s?.repo ? s.files.length : 0, branch: s?.repo ? (s.branch ?? session.worktree?.branch ?? null) : (session.worktree?.branch ?? null), repo: !!s?.repo || !!session.worktree }
          lruSet(gitInfoCache, session.id, next, 30)
          useHarness.getState().setGitChanges(session.id, next.changes)
          if (live) setInfo(next)
        },
        (err) => {
          warn('reading git status', err)
          if (live) setInfo({ changes: 0, branch: session.worktree?.branch ?? null, repo: !!session.worktree })
        }
      )
    }
    loadGit.current()
    const onFocus = () => loadGit.current()
    window.addEventListener('focus', onFocus)
    const t = setInterval(() => loadGit.current(), 30_000)
    return () => {
      live = false
      window.removeEventListener('focus', onFocus)
      clearInterval(t)
      loadGit.current = () => undefined
    }
  }, [session.id, session.workspace, session.container, session.worktree, hasFolder])

  useEvent('chat', (e) => {
    if (e.sessionId === session.id && (e.type === 'end' || e.type === 'setup')) loadGit.current()
  })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  useEvent('panel', (e) => {
    if (e.sessionId !== session.id || e.type !== 'files-changed') return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => loadGit.current(), 450)
  })

  return {
    ...info,
    refresh: () => {
      loadGit.current()
      useBranchTick.setState((s) => ({ tick: s.tick + 1 }))
    }
  }
}

const useBranchTick = create<{ tick: number }>(() => ({ tick: 0 }))
const branches = new Map<string, string | null>()

export function useProjectBranch(project: Project | undefined): string | null {
  const id = project?.folder ? project.id : null
  const key = `${id}:${project?.folder}`
  const tick = useBranchTick((s) => s.tick)
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!id) return
    let live = true
    const read = () => {
      if (document.hidden) return
      void api.projects.branch(id).then((branch) => {
        if (branches.get(key) === branch) return
        branches.set(key, branch)
        if (live) redraw((n) => n + 1)
      }, warned('reading the project branch'))
    }
    read()
    const off = onEvent('chat', (e) => e.type === 'end' && read())
    window.addEventListener('focus', read)
    const timer = setInterval(read, 30_000)
    return () => {
      live = false
      off()
      window.removeEventListener('focus', read)
      clearInterval(timer)
    }
  }, [id, key, tick])
  return id ? (branches.get(key) ?? null) : null
}
