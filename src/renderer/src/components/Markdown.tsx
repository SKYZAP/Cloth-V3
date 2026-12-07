import { createContext, memo, useContext, useMemo, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import clsx from 'clsx'
import { Check, Copy, Image as ImageIcon } from '@phosphor-icons/react'
import type { RagHit } from '@shared/types'
import { Diagram } from './Diagram'
import { FileCode, useFileHref } from './FileLink'
import { openWorkspaceFile } from '@/pages/chat/setupNav'
import { AgentToken, SkillToken } from '@/pages/chat/slash'
import { tagLinks, type MessageTags } from '@shared/message-tags'
import { highlightCode } from '@/lib/syntax'

const REMARK_PLUGINS = [remarkGfm]

interface MdContext {
  references?: RagHit[]
  user?: MessageTags
  streaming?: boolean
}

const MarkdownCtx = createContext<MdContext>({})

function MdLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const { references, user } = useContext(MarkdownCtx)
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
}

// Inline code naming a file in the chat's folder opens it in the file viewer (blocks end in a newline).
function MdCode({ className, children }: { className?: string; children?: React.ReactNode }) {
  const text = extractText(children)
  if (className || text.includes('\n')) return <code className={className}>{children}</code>
  return <FileCode text={text} />
}

function MdImg({ src, alt }: { src?: string; alt?: string }) {
  return <ReplyImage src={typeof src === 'string' ? src : ''} alt={alt ?? ''} />
}

// The wrapper draws the frame and scrolls sideways, so the table itself can fill the width.
function MdTable({ children }: { children?: React.ReactNode }) {
  return (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  )
}

function MdPre({ children }: { children?: React.ReactNode }) {
  const { streaming } = useContext(MarkdownCtx)
  // ```mermaid blocks are drawn as diagrams.
  const mermaid = mermaidSource(children)
  if (mermaid !== null) return <Diagram source={mermaid} streaming={streaming} />
  return <CodeBlock>{children}</CodeBlock>
}

/** Module-level stable component map so React never unmounts/remounts CodeBlock, Diagram, or ReplyImage during streaming. */
const COMPONENTS: Components = {
  a: MdLink,
  code: MdCode,
  img: MdImg,
  table: MdTable,
  pre: MdPre
}

const MarkdownBlock = memo(function MarkdownBlock({ source }: { source: string }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
      {source}
    </ReactMarkdown>
  )
})

const REF_DEF_RE = /^\s{0,3}\[[^\]]+\]:\s/m
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/
const CONTINUATION_RE = /^\s*(?:[-*+]\s|\d+[.)]\s|>\s|\|| {2,}|\t)/

/**
 * Splits a streaming Markdown document at safe top-level blank-line boundaries outside fenced code blocks
 * so completed paragraphs/fences stay memoized and only the live tail block re-parses on each token delta.
 */
function splitStreamingBlocks(source: string): string[] {
  if (source.length < 600 || REF_DEF_RE.test(source)) return [source]
  const lines = source.split('\n')
  const blocks: string[] = []
  let start = 0
  let fenceChar = ''
  let fenceLen = 0
  let sawBlank = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fm = FENCE_RE.exec(line)
    if (fm) {
      const ch = fm[1][0]
      const len = fm[1].length
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = len
      } else if (ch === fenceChar && len >= fenceLen && line.trim() === fm[1]) {
        fenceChar = ''
        fenceLen = 0
      }
      sawBlank = false
      continue
    }
    if (fenceChar) continue
    if (!line.trim()) {
      sawBlank = true
      continue
    }
    if (sawBlank && i > start && !CONTINUATION_RE.test(line)) {
      const chunk = lines.slice(start, i).join('\n').trimEnd()
      if (chunk) blocks.push(chunk)
      start = i
    }
    sawBlank = false
  }
  const tail = lines.slice(start).join('\n')
  if (tail || !blocks.length) blocks.push(tail)
  return blocks
}

/**
 * Markdown renderer with code-copy buttons and [n] citation chips linked to RAG hits. `user`: a message the person
 * wrote: line breaks kept as typed, long lines and code wrapped, and its `/skill` and `@agent` tags shown as tokens.
 */
export const Markdown = memo(function Markdown({ text, references, streaming, className, user }: { text: string; references?: RagHit[]; streaming?: boolean; className?: string; user?: MessageTags }) {
  const source = useMemo(() => {
    const withCites = references?.length ? text.replace(/\[(\d{1,2})\](?!\()/g, (m, n) => (Number(n) <= references.length ? `[${n}](#cite-${n})` : m)) : text
    return user ? tagLinks(withCites, user) : withCites
  }, [text, references, user])

  const blocks = useMemo(() => (streaming && !user ? splitStreamingBlocks(source) : null), [source, streaming, user])
  const settledCtx = useMemo<MdContext>(() => ({ references, user, streaming: false }), [references, user])
  const liveCtx = useMemo<MdContext>(() => ({ references, user, streaming }), [references, user, streaming])

  return (
    <div className={clsx('prose-cloth', user && 'prose-user', streaming && 'streaming-caret', className)}>
      {blocks && blocks.length > 1 ? (
        <>
          <MarkdownCtx.Provider value={settledCtx}>
            {blocks.slice(0, -1).map((chunk, i) => (
              <MarkdownBlock key={i} source={chunk} />
            ))}
          </MarkdownCtx.Provider>
          <MarkdownCtx.Provider value={liveCtx}>
            <MarkdownBlock source={blocks[blocks.length - 1]} />
          </MarkdownCtx.Provider>
        </>
      ) : (
        <MarkdownCtx.Provider value={liveCtx}>
          <MarkdownBlock source={source} />
        </MarkdownCtx.Provider>
      )}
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

function codeLang(children: React.ReactNode): string | undefined {
  const code = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string } } | null
  const m = /\blanguage-([\w+-]+)\b/.exec(code?.props?.className ?? '')
  return m?.[1]
}

function CodeBlock({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false)
  const text = extractText(children)
  const lang = codeLang(children)
  const highlighted = useMemo(() => {
    if (!text || text.length > 20_000) return null
    const lines = text.replace(/\n$/, '').split('\n')
    return lines.map((line, i) => (
      <span key={i}>
        {highlightCode(line, lang)}
        {i < lines.length - 1 ? '\n' : null}
      </span>
    ))
  }, [text, lang])
  return (
    <div className="group/code relative">
      {lang && (
        <span className="pointer-events-none absolute right-9 top-2 font-mono text-micro text-dim opacity-0 transition-opacity group-hover/code:opacity-100">
          {lang}
        </span>
      )}
      <button
        onClick={() => {
          void navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        }}
        className="absolute right-2 top-2 hidden h-6 w-6 items-center justify-center rounded border border-line bg-elev text-dim hover:text-fg group-hover/code:flex"
        title="Copy"
        aria-label={copied ? 'Copied' : 'Copy code'}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
      <pre>{highlighted ? <code className={lang ? `language-${lang}` : undefined}>{highlighted}</code> : children}</pre>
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
