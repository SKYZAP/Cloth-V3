import { ArrowSquareOut } from '@phosphor-icons/react'
import type { DoneTicket, TicketDocs } from '@shared/boards'
import { api, useAsync } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { Inspector } from '@/components/Inspector'
import { Button, Spinner } from '@/components/ui'
import { DrawerHead, SpecView } from './parts'
import { doneSub } from './ticketText'

export function DoneDrawer({ ticket, onClose }: { ticket: DoneTicket | null; onClose(): void }) {
  useBackHandler(!!ticket, onClose)
  return (
    <Inspector open={!!ticket} label={ticket?.title ?? 'Ticket'} onClose={onClose} width={580}>
      {ticket && <Body key={ticket.id} ticket={ticket} onClose={onClose} />}
    </Inspector>
  )
}

function Body({ ticket: t, onClose }: { ticket: DoneTicket; onClose(): void }) {
  const { data: docs, error } = useAsync<TicketDocs>(() => api.boards.docs(t.id), [t.id])
  return (
    <>
      <DrawerHead title={t.title} onClose={onClose}>
        <div className="mt-1.5 flex min-w-0 items-center gap-2 text-ui text-muted">
          <span className="min-w-0 truncate">{doneSub(t)}</span>
          <span className="ml-auto shrink-0 pr-2 font-mono text-caption text-dim">{t.key}</span>
        </div>
      </DrawerHead>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [overflow-wrap:anywhere]">
        {docs ? docs.spec ? <SpecView docs={docs} /> : <p className="text-ui text-dim">This ticket has no spec.</p> : error ? <p role="alert" className="text-ui text-danger-hi">{String(error)}</p> : <Spinner />}
      </div>
      {t.url && (
        <div className="flex shrink-0 border-t border-line px-5 py-3.5">
          <Button className="h-9 flex-1" icon={<ArrowSquareOut size={14} />} onClick={() => void api.app.openExternal(t.url)}>{/\/pull\/\d/.test(t.url) ? 'Open the pull request' : 'Open the ticket'}</Button>
        </div>
      )}
    </>
  )
}
