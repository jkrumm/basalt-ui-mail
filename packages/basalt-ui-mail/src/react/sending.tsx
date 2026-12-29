/** A mail on its way, in Drafts: who it goes to, and Undo with the seconds left while it can be taken back. */
import type { ReactElement } from 'react'
import { Undo2 } from 'lucide-react'
import { useNow } from 'basalt-ui'
import { Badge } from 'basalt-ui/ui/badge'
import { Button } from 'basalt-ui/ui/button'
import type { MailSource } from '../core/source.js'
import type { OutboxItem } from '../core/types.js'
import { undoSend } from './send.js'
import { named, recipientLine } from './text.js'

export function SendingLine({
  source,
  item,
}: {
  source: MailSource
  item: OutboxItem
}): ReactElement {
  const now = useNow(1000)
  const left = Math.ceil((Date.parse(item.sendAt) - now.valueOf()) / 1000)
  const to = recipientLine(item.to)
  return (
    <div
      data-slot="mail-sending"
      className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2 text-sm"
    >
      <Badge tone="info">Sending</Badge>
      <span className="min-w-0 flex-1 truncate">
        {[to && `To ${to}`, named(item.subject) ?? '(no subject)'].filter(Boolean).join(' · ')}
      </span>
      {left > 0 && (
        <Button variant="secondary" size="sm" onClick={() => undoSend(source, item.id)}>
          <Undo2 />
          {`Undo · ${left} s`}
        </Button>
      )}
    </div>
  )
}
