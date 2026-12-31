/**
 * The lines of sends that have no row: on top of Sent each one on its way or sent and not yet listed, with Undo while
 * it can be taken back; and on every tab each one that failed or may not have left, with its draft.
 */
import type { ReactElement, ReactNode } from 'react'
import { SquarePen, Undo2 } from 'lucide-react'
import { useNow } from 'basalt-ui'
import { Badge } from 'basalt-ui/ui/badge'
import { Button } from 'basalt-ui/ui/button'
import type { MailSource } from '../core/source.js'
import type { ConversationRow, OutboxItem } from '../core/types.js'
import { undoSend } from './send.js'
import { named, recipientLine } from './text.js'

/** The ids of the sends whose mail one of these rows holds. */
export const heldBy = (rows: readonly ConversationRow[]): ReadonlySet<string> =>
  new Set(rows.flatMap((row) => row.sent?.outboxIds ?? []))

/**
 * The sends to draw above these rows of the sent list, the newest first: each still on its way, and each sent one
 * until a row holds it. One that left before the last row of an unfinished list is further down.
 */
export function unlisted(
  sends: readonly OutboxItem[],
  rows: readonly ConversationRow[],
  hasMore: boolean,
): OutboxItem[] {
  const held = heldBy(rows)
  const last = hasMore ? rows.at(-1)?.sent?.at : undefined
  return sends
    .filter(
      ({ id, status, sendAt }) =>
        !held.has(id) &&
        (status === 'queued' ||
          status === 'sending' ||
          (status === 'sent' && (last === undefined || Date.parse(sendAt) >= Date.parse(last)))),
    )
    .toSorted((a, b) => Date.parse(b.sendAt) - Date.parse(a.sendAt))
}

/** The frame of a send's line: its state, who it goes to over what it is, and its one action. */
function Line({
  slot,
  badge,
  to,
  subject,
  reason,
  action,
}: {
  slot: string
  badge: ReactNode
  to: string | undefined
  subject: string
  /** Why it did not leave. */
  reason?: string | null
  action: ReactNode
}): ReactElement {
  return (
    <div
      role={slot === 'mail-stuck' ? 'status' : undefined}
      data-slot={slot}
      className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2 text-sm"
    >
      {badge}
      <span className="flex min-w-0 flex-1 flex-col">
        {to !== undefined && <span className="truncate">{`To ${to}`}</span>}
        {/* The shot check reads the mark: one line per send, and the draft shows the whole subject. */}
        <span data-shot-cut="one line per send" className="truncate">
          {subject}
        </span>
        {/* The reason wraps: on a phone one line would cut it off. */}
        {reason && <span className="line-clamp-2 text-xs text-muted-foreground">{reason}</span>}
      </span>
      {action}
    </div>
  )
}

export function SendingLine({
  source,
  item,
}: {
  source: MailSource
  item: OutboxItem
}): ReactElement {
  const now = useNow(1000)
  const sent = item.status === 'sent'
  const left = Math.ceil((Date.parse(item.sendAt) - now.valueOf()) / 1000)
  return (
    <Line
      slot="mail-sending"
      badge={<Badge tone={sent ? 'good' : 'info'}>{sent ? 'Sent' : 'Sending'}</Badge>}
      to={recipientLine(item.to)}
      subject={named(item.subject) ?? '(no subject)'}
      action={
        item.status === 'queued' &&
        left > 0 && (
          <Button variant="secondary" size="sm" onClick={() => undoSend(source, item.id)}>
            <Undo2 />
            {`Undo · ${left} s`}
          </Button>
        )
      }
    />
  )
}

/** A mail that did not leave, or may not have, with the way back to its draft. */
export function StuckLine({
  item,
  onOpen,
}: {
  item: OutboxItem
  onOpen: () => void
}): ReactElement {
  const failed = item.status === 'failed'
  return (
    <Line
      slot="mail-stuck"
      badge={<Badge tone={failed ? 'bad' : 'warn'}>{failed ? 'Not sent' : 'Not confirmed'}</Badge>}
      to={recipientLine(item.to)}
      subject={named(item.subject) ?? '(no subject)'}
      reason={named(item.reason)}
      action={
        <Button variant="secondary" size="sm" onClick={onOpen}>
          <SquarePen />
          Open draft
        </Button>
      }
    />
  )
}
