/*
 * Copying from a chat keeps its formatting: the clipboard gets Markdown as plain text (pastes into a message box,
 * an editor or a terminal as written) and HTML (pastes into a document or an email as headings, lists and code).
 */
import { marked } from 'marked'
import TurndownService from 'turndown'

/** A message's text blocks as one piece: empty blocks (around tool calls) dropped, so it starts with what was said. */
export function joinText(blocks: { type: string; text?: string }[], sep = '\n\n'): string {
  return blocks
    .map((b) => (b.type === 'text' ? (b.text ?? '').trim() : ''))
    .filter(Boolean)
    .join(sep)
}

/** Markdown to the clipboard, with an HTML copy of it beside. */
export async function copyMarkdown(markdown: string): Promise<void> {
  const text = markdown.trim()
  try {
    const html = await marked.parse(text, { gfm: true })
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })
    ])
  } catch {
    await navigator.clipboard.writeText(text)
  }
}

let turndown: TurndownService | null = null
function toMarkdown(el: HTMLElement): string {
  if (!turndown) {
    turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' })
    // Text is copied as written: no backslashes before the * and _ in names like file_name.
    turndown.escape = (s) => s
    // "- item" and "1. item", one space after the marker, nested items indented under the text.
    turndown.addRule('item', {
      filter: 'li',
      replacement: (content, n) => {
        const parent = n.parentNode as HTMLElement
        const marker = parent.nodeName === 'OL' ? `${Number(parent.getAttribute('start') ?? 1) + [...parent.children].indexOf(n as HTMLElement)}. ` : '- '
        const body = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n(?=.)/g, `\n${' '.repeat(marker.length)}`)
        return marker + body + (n.nextSibling && !/\n$/.test(body) ? '\n' : '')
      }
    })
    turndown.addRule('strike', { filter: ['del', 's'], replacement: (c) => `~~${c}~~` })
    // Fenced blocks keep their language (react-markdown puts it on the <code> as language-x).
    turndown.addRule('fence', {
      filter: (n) => n.nodeName === 'PRE' && !!n.querySelector('code'),
      replacement: (_c, n) => {
        const code = (n as HTMLElement).querySelector('code')!
        const lang = /language-(\S+)/.exec(code.className)?.[1] ?? ''
        return `\n\n\`\`\`${lang}\n${(code.textContent ?? '').replace(/\n$/, '')}\n\`\`\`\n\n`
      }
    })
    turndown.addRule('table', {
      filter: 'table',
      replacement: (_c, n) => {
        const rows = [...(n as HTMLTableElement).rows].map((r) => [...r.cells].map((c) => (c.textContent ?? '').trim().replace(/\|/g, '\\|')))
        if (!rows.length) return ''
        const line = (cells: string[]) => `| ${cells.join(' | ')} |`
        return `\n\n${[line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n')}\n\n`
      }
    })
  }
  return turndown.turndown(el)
}

/**
 * A copy from the transcript (Ctrl+C on selected text): Markdown and clean HTML instead of the browser's copy, which
 * carries the page's dark colours and the gaps between laid-out blocks. Buttons, icons and hover cards are left out.
 * Copies inside a box you type in, and selections inside one code block, are left to the browser.
 */
export function copySelection(e: React.ClipboardEvent<HTMLElement>): void {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return
  const range = sel.getRangeAt(0)
  const start = range.commonAncestorContainer
  const host = start instanceof Element ? start : start.parentElement
  if (!host || host.closest('input, textarea, [contenteditable], .xterm')) return
  if (!e.currentTarget.contains(host)) return
  const box = document.createElement('div')
  box.appendChild(range.cloneContents())
  box.querySelectorAll('button, svg, [aria-hidden="true"], [data-nocopy]').forEach((n) => n.remove())
  // A selection within one code block: plain code, as written.
  if (host.closest('pre')) {
    e.clipboardData.setData('text/plain', box.textContent ?? '')
    e.preventDefault()
    return
  }
  const markdown = toMarkdown(box).trim()
  if (!markdown) return
  e.clipboardData.setData('text/plain', markdown)
  e.clipboardData.setData('text/html', box.innerHTML)
  e.preventDefault()
}
