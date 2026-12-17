import TurndownService from 'turndown'

export function joinText(blocks: { type: string; text?: string }[], sep = '\n\n'): string {
  return blocks
    .map((b) => (b.type === 'text' ? (b.text ?? '').trim() : ''))
    .filter(Boolean)
    .join(sep)
}

export async function copyMarkdown(markdown: string): Promise<void> {
  const text = markdown.trim()
  try {
    const { marked } = await import('marked')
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
    turndown.escape = (s) => s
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

const STRUCTURE = /<(h[1-6]|ul|ol|li|pre|blockquote|table|strong|em|code)[\s>]|<a\s[^>]*href|<(b|i)>/i
const MARKDOWN = /^\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```)|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/m

export function markdownFromPaste(plain: string, html: string): string | null {
  if (!html || !STRUCTURE.test(html) || MARKDOWN.test(plain)) return null
  const doc = new DOMParser().parseFromString(/<body[\s>]/i.test(html) ? html : `<html><body>${html}</body></html>`, 'text/html')
  doc.querySelectorAll('style, script, meta, title, link').forEach((n) => n.remove())
  doc.querySelectorAll('b[id^="docs-internal-guid"]').forEach((b) => b.replaceWith(...b.childNodes))
  const markdown = toMarkdown(doc.body)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return markdown && markdown !== plain.trim() ? markdown : null
}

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
