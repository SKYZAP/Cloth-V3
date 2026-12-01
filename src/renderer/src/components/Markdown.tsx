import { memo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import clsx from 'clsx'
import { Check, Copy, ImageIcon } from 'lucide-react'
import type { RagHit } from '@shared/types'
import { Diagram } from './Diagram'
import { FileCode, useFileHref } from './FileLink'
import { openWorkspaceFile } from '@/pages/chat/setupNav'
import { AgentToken, SkillToken } from '@/pages/chat/slash'
import { tagLinks, type MessageTags } from '@shared/message-tags'

/**
 * Markdown renderer with code-copy buttons and [n] citation chips linked to RAG hits. `user`: a message the person
 * wrote: line breaks kept as typed, long lines and code wrapped, and its `/skill` and `@agent` tags shown as tokens.
 */
export const Markdown = memo(function Markdown({ text, references, streaming, className, user }: { text: string; references?: RagHit[]; streaming?: boolean; className?: string; user?: MessageTags }) {
  const withCites = references?.length ? text.replace(/\[(\d{1,2})\](?!\()/g, (m, n) => (Number(n) <= references.length ? `[${n}](#cite-${n})` : m)) : text
  const source = user ? tagLinks(withCites, user) : withCites
  return (
    <div className={clsx('prose-cloth', user && 'prose-user', streaming && 'streaming-caret', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            if (href?.startsWith('#cite-') && references) {
              const hit = references[Number(href.slice(6)) - 1]
              return <Citation n={Number(href.slice(6))} hit={hit} />
            }
            if (user && href?.startsWith('#skill:')) return <SkillToken name={decodeURIComponent(href.slice(7))} />
            if (user && href?.startsWith('#agent:')) {
              const slug = decodeURIComponent(href.slice(7))
              return <AgentToken slug={slug} name={user.agents.get(slug.toLowerCase()) ?? slug} />
            }
            return <ReplyLink href={href}>{children}</ReplyLink>
          },
          // Inline code naming a file in the chat's folder opens it in the file viewer (blocks end in a newline).
          code({ className, children }) {
            const text = extractText(children)
            if (className || text.includes('\n')) return <code className={className}>{children}</code>
            return <FileCode text={text} />
          },
          img({ src, alt }) {
            return <ReplyImage src={typeof src === 'string' ? src : ''} alt={alt ?? ''} />
          },
          // The wrapper draws the frame and scrolls sideways, so the table itself can fill the width.
          table({ children }) {
            return (
              <div className="table-wrap">
                <table>{children}</table>
              </div>
            )
          },
          pre({ children }) {
            // ```mermaid blocks are drawn as diagrams.
            const mermaid = mermaidSource(children)
            if (mermaid !== null) return <Diagram source={mermaid} streaming={streaming} />
            return <CodeBlock>{children}</CodeBlock>
          }
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  )
})

/** A link in a reply: a file path opens in the chat's file viewer, anything else in the browser. */
function ReplyLink({ href, children }: { href?: string; children: React.ReactNode }) {
  const file = useFileHref(href)
  if (file)
    return (
      <a
        href={href}
        title={`Open ${file} in the file viewer`}
        onClick={(e) => {
          e.preventDefault()
          openWorkspaceFile(file)
        }}
      >
        {children}
      </a>
    )
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

/**
 * An image in a reply. Replies can be steered by what the model reads (pages, tickets, tool results), and
 * loading an image sends its address, which can carry data out. So images from the web wait for a click;
 * Cloth's own (cloth-image:, data:, blob:) show straight away.
 */
function ReplyImage({ src, alt }: { src: string; alt: string }) {
  const remote = /^https?:/i.test(src)
  const [load, setLoad] = useState(!remote)
  if (!src) return null
  if (load) return <img src={src} alt={alt} loading="lazy" />
  let host = src
  try {
    host = new URL(src).host
  } catch {
    /* show the raw address */
  }
  return (
    <button
      type="button"
      onClick={() => setLoad(true)}
      title={`Load ${src}`}
      className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-md border border-line bg-elev px-2 py-1 text-caption text-muted hover:border-line-strong hover:text-fg"
    >
      <ImageIcon size={13} className="shrink-0" aria-hidden="true" />
      <span className="truncate">Load image{alt ? `: ${alt}` : ''} from {host}</span>
    </button>
  )
}

function Citation({ n, hit }: { n: number; hit?: RagHit }) {
  return (
    <span className="group/cite relative inline-block align-baseline">
      <span className="mx-px inline-flex h-4 min-w-4 cursor-default items-center justify-center rounded bg-elev-2 px-1 text-micro font-semibold text-muted no-underline">{n}</span>
      {hit && (
        <span data-nocopy className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 hidden w-80 -translate-x-1/2 rounded-lg border border-line-strong bg-elev p-2.5 text-left text-caption leading-snug shadow-xl shadow-black/50 group-hover/cite:block">
          <span className="block font-semibold text-fg">{hit.title}</span>
          {hit.headingPath && <span className="block text-dim">{hit.headingPath}</span>}
          <span className="mt-1 block text-muted">{hit.text.slice(0, 260)}…</span>
          <span className="mt-1 block truncate font-mono text-micro text-dim">{hit.source}</span>
        </span>
      )}
    </span>
  )
}

function CodeBlock({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false)
  const text = extractText(children)
  return (
    <div className="group/code relative">
      <button
        onClick={() => {
          void navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        }}
        className="absolute right-2 top-2 hidden h-6 w-6 items-center justify-center rounded border border-line bg-elev text-dim hover:text-fg group-hover/code:flex"
        title="Copy"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
      <pre>{children}</pre>
    </div>
  )
}

/** The text of a ```mermaid code block, or null for any other block. */
function mermaidSource(children: React.ReactNode): string | null {
  const code = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string; children?: React.ReactNode } } | null
  if (!code?.props || !/\blanguage-mermaid\b/.test(code.props.className ?? '')) return null
  return extractText(code.props.children).replace(/\n$/, '')
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (node && typeof node === 'object' && 'props' in node) return extractText((node as { props: { children?: React.ReactNode } }).props.children)
  return ''
}
