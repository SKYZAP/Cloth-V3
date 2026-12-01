import { beforeAll, describe, expect, it } from 'vitest'
import { DOMParser } from 'linkedom'
import { tagLinks } from '../src/shared/message-tags'

const tags = { skills: new Set(['frontend-design']), agents: new Map([['code-reviewer', 'Code reviewer']]) }

describe('sent messages in Markdown', () => {
  it('turns invoked skills and known agents into tokens, outside code only', () => {
    expect(tagLinks('/frontend-design make the page, then @code-reviewer check it', tags)).toBe('[/frontend-design](#skill:frontend-design) make the page, then [@code-reviewer](#agent:code-reviewer) check it')
    // Anything else, and anything in code, stays as written.
    expect(tagLinks('see /etc/hosts and @someone', tags)).toBe('see /etc/hosts and @someone')
    expect(tagLinks('run `/frontend-design` or\n```\n@code-reviewer\n```', tags)).toBe('run `/frontend-design` or\n```\n@code-reviewer\n```')
  })
})

describe('pasting formatted text', () => {
  let markdownFromPaste: (plain: string, html: string) => string | null
  beforeAll(async () => {
    // The paste reads the clipboard's HTML with the browser's DOMParser.
    ;(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser
    // Loaded by path at run time: it's browser code, which the tests' typecheck (no DOM types) doesn't follow.
    const path = '../src/renderer/src/lib/copy'
    ;({ markdownFromPaste } = (await import(/* @vite-ignore */ path)) as { markdownFromPaste: typeof markdownFromPaste })
  })

  it('keeps headings, lists, links, bold and code from a web page or document', () => {
    const html = '<h2>Setup</h2><p>Run <code>npm i</code>, then read <a href="https://example.com/docs">the docs</a>.</p><ul><li><strong>Fast</strong> builds</li><li>Tests</li></ul>'
    const plain = 'Setup\nRun npm i, then read the docs.\nFast builds\nTests'
    expect(markdownFromPaste(plain, html)).toBe('## Setup\n\nRun `npm i`, then read [the docs](https://example.com/docs).\n\n- **Fast** builds\n- Tests')
  })

  it('leaves plain text, Markdown and code from an editor as they are', () => {
    expect(markdownFromPaste('just text', '')).toBeNull()
    // Copied from a chat: the plain text is already Markdown.
    expect(markdownFromPaste('## Setup\n\n- one', '<h2>Setup</h2><ul><li>one</li></ul>')).toBeNull()
    // An editor copies code as styled spans: no formatting to keep.
    expect(markdownFromPaste('const a = 1', '<div style="color:#ccc"><span style="color:#569cd6">const</span> a = 1</div>')).toBeNull()
  })

  it("doesn't bold a whole Google Docs copy", () => {
    const html = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p>Plan</p><ul><li>Ship it</li></ul></b>'
    expect(markdownFromPaste('Plan\nShip it', html)).toBe('Plan\n\n- Ship it')
  })
})
