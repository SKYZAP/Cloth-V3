import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { json } from '@codemirror/lang-json'
import { javascript } from '@codemirror/lang-javascript'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

const theme = EditorView.theme({
  '&': { color: 'var(--color-fg)', backgroundColor: 'transparent' },
  '.cm-content': { caretColor: 'var(--color-crimson-hi)', padding: '12px 0' },
  '.cm-cursor': { borderLeftColor: 'var(--color-crimson-hi)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--color-dim)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in oklab, var(--color-tint) 3%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-muted)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--color-selection) !important' },
  '.cm-line': { padding: '0 14px' }
})

const colors = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.controlKeyword], color: 'var(--color-syntax-keyword)' },
    { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.monospace], color: 'var(--color-syntax-string)' },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--color-syntax-number)' },
    { tag: [tags.typeName, tags.className, tags.tagName, tags.propertyName, tags.attributeName], color: 'var(--color-syntax-type)' },
    { tag: [tags.comment, tags.meta, tags.processingInstruction], color: 'var(--color-dim)', fontStyle: 'italic' },
    { tag: [tags.link, tags.url], color: 'var(--color-info)' },
    { tag: tags.heading, color: 'var(--color-fg)', fontWeight: '600' },
    { tag: tags.strong, fontWeight: '600' },
    { tag: tags.emphasis, fontStyle: 'italic' }
  ])
)

const EXTENSIONS = {
  markdown: [EditorView.lineWrapping, theme, colors, markdown()],
  json: [EditorView.lineWrapping, theme, colors, json()],
  javascript: [EditorView.lineWrapping, theme, colors, javascript()],
  tsx: [EditorView.lineWrapping, theme, colors, javascript({ jsx: true, typescript: true })],
  text: [EditorView.lineWrapping, theme, colors]
}

const BASIC_SETUP = { foldGutter: false, highlightActiveLineGutter: true, lineNumbers: true, autocompletion: false }

export interface EditorProps {
  value: string
  onChange?(v: string): void
  lang?: 'markdown' | 'json' | 'javascript' | 'tsx' | 'text'
  height?: string
  readOnly?: boolean
  placeholder?: string
}

export default function EditorCore({ value, onChange, lang = 'markdown', height = '100%', readOnly, placeholder }: EditorProps) {
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      height={height}
      theme="none"
      readOnly={readOnly}
      placeholder={placeholder}
      extensions={EXTENSIONS[lang]}
      basicSetup={BASIC_SETUP}
      className="h-full"
    />
  )
}
