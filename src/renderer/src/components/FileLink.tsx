import { createContext, useContext } from 'react'
import clsx from 'clsx'
import { filePathIn, relativeTo } from '@shared/file-links'
import { openWorkspaceFile } from '@/pages/chat/setupNav'

export const FileLinks = createContext<{ root: string | null } | null>(null)

export function useFileTarget(raw: string): string | null {
  const ctx = useContext(FileLinks)
  if (!ctx) return null
  const path = filePathIn(raw)
  return path ? relativeTo(ctx.root, path) : null
}

export function FileCode({ text, className }: { text: string; className?: string }) {
  const rel = useFileTarget(text)
  if (!rel) return <code className={className}>{text}</code>
  return (
    <button type="button" onClick={() => openWorkspaceFile(rel)} title={`Open ${rel} in the file viewer`} className={clsx('file-link', className)}>
      <code>{text}</code>
    </button>
  )
}

export function useFileHref(href: string | undefined): string | null {
  const ctx = useContext(FileLinks)
  if (!ctx || !href || href.startsWith('#') || /^(?:https?|mailto|tel):/i.test(href)) return null
  let decoded = href
  try {
    decoded = decodeURI(href)
  } catch {
    // lint-allow errors/no-swallow: an href that is not valid percent-encoding is used as written
  }
  const path = filePathIn(decoded, true)
  return path ? relativeTo(ctx.root, path) : null
}
