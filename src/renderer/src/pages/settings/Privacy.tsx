import { useState } from 'react'
import { CaretRight } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { AskBeforeSending, SentFilter } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { bytes } from '@/lib/format'
import { isMobile } from '@/lib/platform'
import { openSettingsView } from '@/lib/settings-place'
import { attempt, useApp } from '@/lib/store'
import { Button, Segmented, Select, Spinner, confirmAction } from '@/components/ui'
import { Problem, Row, useSettings, WIDE } from './parts'
import { whenText } from './when'

const ASK: { value: AskBeforeSending; label: string }[] = [
  { value: 'never', label: 'Send it' },
  { value: 'chat', label: 'Ask once per chat' },
  { value: 'each', label: 'Ask every time' }
]

const FILTERS: { value: SentFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'chats', label: 'Chats' },
  { value: 'cloth', label: 'Cloth itself' }
]

const PAGE = 50
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function AskBeforeSendingRow() {
  const [s, update] = useSettings()
  return (
    <Row id="askBeforeSending">
      <Select className={WIDE} aria-label="Before anything is sent out" value={s.askBeforeSending} onChange={(e) => update({ askBeforeSending: e.target.value as AskBeforeSending })}>
        {ASK.map((a) => (
          <option key={a.value} value={a.value}>
            {a.label}
          </option>
        ))}
      </Select>
    </Row>
  )
}

export function SentRow() {
  const { data } = useAsync(() => api.privacy.summary(), [])
  return (
    <Row id="sent" hint={data && (data.chats ? `${plural(data.chats, 'chat')} used a cloud model this week` : 'No chats used a cloud model this week')}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('sent')}>
        See the list
      </Button>
    </Row>
  )
}

export function SentView() {
  const [filter, setFilter] = useState<SentFilter>('all')
  const [most, setMost] = useState(PAGE)
  const { data: rows, error, reload } = useAsync(() => api.privacy.list(filter), [filter])
  useEvent('sent', () => void reload())
  const save = async () => {
    const path = await attempt(() => api.privacy.save())
    if (path) useApp.getState().toast(`Saved ${path}`, 'ok')
  }
  const clear = async () => {
    if (!(await confirmAction('The list is emptied. This doesn’t take back anything that was sent.', { title: 'Clear the list?', confirmLabel: 'Clear list', danger: true }))) return
    await attempt(() => api.privacy.clear())
    void reload()
  }
  const pick = (f: SentFilter) => {
    setFilter(f)
    setMost(PAGE)
  }
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented label="Show" value={filter} onChange={pick} items={FILTERS} />
        <span className="flex-1" />
        {!isMobile && !!rows?.length && (
          <>
            <Button size="sm" onClick={() => void save()}>
              Save the list
            </Button>
            <Button size="sm" variant="danger" onClick={() => void clear()}>
              Clear list
            </Button>
          </>
        )}
      </div>
      {error ? (
        <Problem>{error}</Problem>
      ) : !rows ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : !rows.length ? (
        <p className="py-8 text-ui text-muted">{filter === 'all' ? 'Nothing has been sent out yet.' : 'Nothing to show here.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-ui">
            <thead>
              <tr className="text-caption text-dim">
                {['When', 'Went to', 'What was sent', 'Why'].map((h) => (
                  <th key={h} className="py-2 pr-4 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, most).map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap py-2.5 pr-4">{upper(whenText(r.at))}</td>
                  <td className="py-2.5 pr-4">
                    <span className="selectable break-all">{r.host}</span>
                    {r.network === 'lan' && <span className="block text-caption text-dim">Your network</span>}
                  </td>
                  <td className="py-2.5 pr-4 text-muted">
                    {r.what}
                    {(r.times > 1 || r.bytes > 0) && <span className="block text-caption text-dim">{[r.times > 1 ? `${r.times} times` : null, r.bytes > 0 ? bytes(r.bytes) : null].filter(Boolean).join(', ')}</span>}
                  </td>
                  <td className="py-2.5 text-muted">
                    {r.why}
                    {r.chatTitle && <span className="block text-caption text-dim">{r.chatTitle}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > most && (
            <Button className="mt-2" onClick={() => setMost((n) => n + PAGE)}>
              Show {Math.min(PAGE, rows.length - most)} more
            </Button>
          )}
        </div>
      )}
      <p className="mt-4 text-caption text-dim">Commands and other programs that Cloth runs can also connect to the internet. Cloth can’t see those.</p>
    </>
  )
}
