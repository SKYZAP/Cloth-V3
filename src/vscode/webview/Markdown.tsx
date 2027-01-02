import { createContext, memo, useContext, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { filePathIn } from '@shared/file-links'
import { highlightCode } from '@/lib/syntax'
import { act } from './lib/host'
import { attempt, chatOf, useCloth } from './lib/store'
import { Copy } from './ui'

const plugins = [remarkGfm]

export const DrawWith = createContext<ComponentType<{ source: string }> | null>(null)

export const openPath = (path: string, line?: number) => void attempt(() => act({ do: 'openFile', root: chatOf(useCloth.getState())?.workspace ?? null, path, line }))

const lineIn = (raw: string) => Number(/(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)$/.exec(raw.trim())?.slice(1).find(Boolean) ?? 0) || undefined

const textOf = (node: ReactNode): string => (Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' ? node : '')

function Code({ className, children }: ComponentProps<'code'>) {
  const text = textOf(children)
  const lang = /language-(\S+)/.exec(className ?? '')?.[1]
  const Draw = useContext(DrawWith)
  if (Draw && lang === 'mermaid') return <Draw source={text} />
  if (lang || text.includes('\n')) {
    const body = text.replace(/\n$/, '')
    return (
      <span className="code">
        <Copy text={body} onCopy={(t) => void act({ do: 'copy', text: t })} />
        <code>
          {body.split('\n').map((line, i) => (
            <span key={i} className="line">
              {highlightCode(line, lang) || ' '}
            </span>
          ))}
        </code>
      </span>
    )
  }
  const path = filePathIn(text)
  if (!path) return <code>{children}</code>
  return (
    <button type="button" className="path" title={`Open ${path}`} onClick={() => openPath(path, lineIn(text))}>
      {text}
    </button>
  )
}

function Link({ href = '', children }: ComponentProps<'a'>) {
  if (/^https?:\/\//i.test(href)) return <a href={href}>{children}</a>
  const path = filePathIn(decodeURI(href), true)
  if (!path) return <>{children}</>
  return (
    <button type="button" className="path" title={`Open ${path}`} onClick={() => openPath(path, lineIn(href))}>
      {children}
    </button>
  )
}

const components = {
  code: Code,
  a: Link,
  img: ({ alt }: ComponentProps<'img'>) => <span className="muted">{alt}</span>,
  table: ({ children }: ComponentProps<'table'>) => (
    <div className="table">
      <table>{children}</table>
    </div>
  )
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
})
