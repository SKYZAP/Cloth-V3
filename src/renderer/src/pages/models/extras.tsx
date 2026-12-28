import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { GeneratedImage, ImageSize, ModelRef } from '@shared/types'
import { api } from '@/lib/api'
import { Button, Modal, Textarea } from '@/components/ui'
import { GeneratedImageCard } from '@/components/GeneratedImageCard'

const cleanNum = (s: string) => s.replace(/[$,\s]/g, '')

export function PriceCell({ value, onChange }: { value: { input: number; output: number } | null; onChange(v: { input: number; output: number } | null): void }) {
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const open = () => {
    setInput(value ? String(value.input) : '')
    setOutput(value ? String(value.output) : '')
    setError(null)
    setEditing(true)
  }
  const commit = () => {
    const rawIn = cleanNum(input)
    const rawOut = cleanNum(output)
    const parsePart = (s: string): number | null | 'bad' => {
      if (!s) return null
      const n = Number(s)
      return Number.isFinite(n) && n >= 0 ? n : 'bad'
    }
    const i = parsePart(rawIn)
    const o = parsePart(rawOut)
    if (i === 'bad' || o === 'bad') {
      setError('Enter non-negative numbers')
      return
    }
    setError(null)
    setEditing(false)
    const next = i !== null || o !== null ? { input: i ?? 0, output: o ?? 0 } : null
    if (JSON.stringify(next) !== JSON.stringify(value)) onChange(next)
  }
  if (!editing) {
    return (
      <button onClick={open} className="font-mono text-caption text-muted hover:text-fg" title="Set price (USD per 1M tokens)">
        {value ? `${value.input} · ${value.output}` : <span className="font-sans">Set price</span>}
      </button>
    )
  }
  const field = (v: string, set: (s: string) => void, label: string, autoFocus?: boolean) => (
    <input
      autoFocus={autoFocus}
      aria-label={label}
      placeholder={label}
      inputMode="decimal"
      value={v}
      onChange={(e) => {
        set(e.target.value)
        if (error) setError(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setEditing(false)
          setError(null)
        }
      }}
      className="h-6 w-full min-w-0 rounded border border-line-strong bg-bg px-1 font-mono text-caption outline-none focus:border-crimson"
    />
  )
  return (
    <div
      className="flex flex-col gap-1"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit()
      }}
    >
      <div className="flex items-center gap-1">
        {field(input, setInput, 'in', true)}
        {field(output, setOutput, 'out')}
      </div>
      {error && <span role="alert" className="font-sans text-micro text-danger-hi">{error}</span>}
    </div>
  )
}


const SIZES: { value: ImageSize; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: '1024x1024', label: 'Square' },
  { value: '1536x1024', label: 'Landscape' },
  { value: '1024x1536', label: 'Portrait' }
]

export function ImagePlayground({ model, onClose }: { model: ModelRef | null; onClose(): void }) {
  const [prompt, setPrompt] = useState('A lighthouse on a rocky coast at dusk, warm light in the window, long exposure sea, cinematic')
  const [size, setSize] = useState<ImageSize>('1024x1024')
  const [image, setImage] = useState<GeneratedImage | null>(null)
  useEffect(() => setImage(null), [model?.modelId])
  const busy = image?.status === 'generating'
  const run = async () => {
    if (!model || !prompt.trim()) return
    const started: GeneratedImage = { status: 'generating', prompt, size, model: model.modelId, startedAt: Date.now() }
    setImage(started)
    try {
      setImage({ ...(await api.images.generate({ prompt, size, model })), startedAt: started.startedAt })
    } catch (err) {
      setImage({ ...started, status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <Modal open={!!model} onClose={onClose} title={<span className="font-mono text-ui">{model?.modelId}</span>} width={560}>
      <div className="space-y-3">
        <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the image" onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void run()} />
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-line bg-panel p-0.5">
            {SIZES.map((s) => (
              <button key={s.value} onClick={() => setSize(s.value)} className={clsx('h-6 rounded px-2.5 text-caption font-medium transition-colors', size === s.value ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted')}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="flex-1" />
          <Button variant="primary" loading={busy} disabled={!prompt.trim()} onClick={() => void run()}>
            Generate
          </Button>
        </div>
        {image && <GeneratedImageCard image={image} onRetry={() => void run()} className="mx-auto max-w-[400px] pt-1" />}
        {!image && <div className="rounded-card border border-dashed border-line-strong p-6 text-center text-caption text-dim">Ctrl+Enter to generate.</div>}
      </div>
    </Modal>
  )
}
