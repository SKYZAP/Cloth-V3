import { useState } from 'react'
import { motion } from 'motion/react'
import { CloudArrowUp, Desktop, Scales } from '@phosphor-icons/react'
import type { StuckOffer } from '@shared/types'
import { plural } from '@shared/text'
import { api, useAsync, useEvent } from '@/lib/api'
import { attempt } from '@/lib/store'
import { formatTokens } from '@/lib/format'
import { tellChat } from '@/lib/tell'
import { Button, Input, Modal, Select } from '@/components/ui'

const keyOf = (m: StuckOffer['model']) => `${m.ref.providerId}::${m.ref.modelId}`

export function StuckCard({ sessionId, running }: { sessionId: string; running: boolean }) {
  const { data: offer, setData } = useAsync(() => api.chat.stuckOffer(sessionId), [sessionId])
  useEvent('chat', (e) => {
    if (e.type === 'stuck' && e.sessionId === sessionId) setData(e.offer)
  })
  return offer && offer.sessionId === sessionId ? <Offer key={offer.id} offer={offer} running={running} /> : null
}

function Offer({ offer, running }: { offer: StuckOffer; running: boolean }) {
  const models = [offer.model, ...offer.others]
  const [picked, setPicked] = useState(keyOf(offer.model))
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [hinting, setHinting] = useState(false)
  const [hint, setHint] = useState('')
  const model = models.find((m) => keyOf(m) === picked) ?? offer.model
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    await attempt(fn)
    setBusy(false)
  }
  const parts = ['Your last message', ...(offer.withError ? ['the last error'] : []), ...(offer.files.length ? [plural(offer.files.length, 'file')] : [])]
  const sending = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  const keepTrying = () =>
    act(async () => {
      await api.chat.dismissStuck(offer.sessionId)
      if (!running) await api.chat.send(offer.sessionId, 'Keep trying, with a different approach.')
    })
  return (
    <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} aria-label="A stronger model may help" className="mb-6 rounded-xl border border-line-strong bg-card px-4 py-3.5">
      <h4 className="flex items-center gap-2.5 text-body font-semibold text-fg">
        <Scales size={17} className="shrink-0 text-info" aria-hidden="true" />
        {offer.title}
      </h4>
      <p className="mt-1.5 text-ui text-muted">A stronger model may do better. Nothing is sent unless you choose it.</p>
      <div className="mt-3 grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 rounded-lg bg-elev-2 px-3.5 py-3 mobile:grid-cols-1">
        <div className="min-w-0">
          <div className="text-caption text-muted">Would be sent</div>
          <div className="mt-0.5 text-ui font-medium text-fg">{sending}</div>
          {offer.files.length > 0 && <div className="mt-0.5 break-words font-mono text-caption text-muted">{offer.files.join(', ')}</div>}
          <button type="button" onClick={() => setReading(true)} className="mt-1 rounded text-caption text-crimson-hi hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
            Read exactly what
          </button>
        </div>
        <div className="min-w-0">
          <div className="text-caption text-muted">Goes to</div>
          {models.length > 1 ? (
            <Select aria-label="Which model to ask" value={picked} disabled={busy} onChange={(e) => setPicked(e.target.value)} className="mt-0.5 w-full">
              {models.map((m) => (
                <option key={keyOf(m)} value={keyOf(m)}>
                  {m.name} ({m.provider})
                </option>
              ))}
            </Select>
          ) : (
            <div className="mt-0.5 break-words text-ui font-medium text-fg">
              {model.name} ({model.provider})
            </div>
          )}
          <div className="mt-0.5 break-words text-caption text-muted">
            {model.local ? 'Stays on this computer' : model.host} · about {formatTokens(offer.tokens)} tokens
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" loading={busy && !hinting} icon={model.local ? <Desktop size={14} /> : <CloudArrowUp size={14} />} onClick={() => void act(() => api.chat.askStronger(offer.sessionId, offer.id, model.ref))}>
          Send this once
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void keepTrying()}>
          Keep trying here
        </Button>
        <Button variant="outline" disabled={busy} aria-expanded={hinting} onClick={() => setHinting(!hinting)}>
          Give it a hint
        </Button>
      </div>
      {hinting && (
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!hint.trim() || busy) return
            void act(async () => {
              await tellChat(offer.sessionId, hint.trim())
              await api.chat.dismissStuck(offer.sessionId)
            })
          }}
        >
          <Input autoFocus value={hint} onChange={(e) => setHint(e.target.value)} aria-label="Your hint" placeholder="What should it try or look at?" className="h-8 min-w-0 flex-1" />
          <Button type="submit" disabled={!hint.trim()} loading={busy}>
            Send
          </Button>
        </form>
      )}
      <Modal open={reading} onClose={() => setReading(false)} width={720} title="Exactly what would be sent">
        <pre className="selectable whitespace-pre-wrap break-words font-mono text-caption text-fg">{offer.sent}</pre>
      </Modal>
    </motion.section>
  )
}
