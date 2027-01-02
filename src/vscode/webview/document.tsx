import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useDrawing } from './lib/drawing'
import { onPush, ready } from './lib/host'
import { DrawWith, Markdown } from './Markdown'
import './style.css'
import './document.css'

function Drawing({ source }: { source: string }) {
  const { host, drawn } = useDrawing(source)
  return (
    <span className="drawing">
      <span ref={host} role="img" aria-label="Diagram" hidden={!drawn} />
      {!drawn && <code>{source}</code>}
    </span>
  )
}

let show: (text: string) => void = () => {}

function Document() {
  const [text, setText] = useState('')
  show = setText
  return (
    <DrawWith value={Drawing}>
      <main>
        <Markdown text={text} />
      </main>
    </DrawWith>
  )
}

createRoot(document.getElementById('root')!).render(<Document />)
onPush((m) => {
  if (m.t === 'document') show(m.text)
})
requestAnimationFrame(ready)
