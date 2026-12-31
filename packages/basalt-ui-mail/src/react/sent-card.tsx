/**
 * What stands in the composer's place once a mail is queued, until the owner leaves it: where the send stands, the
 * subject, and one row of buttons. The send's toast stays away while this is on screen.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode } from 'react'
import {
  ArrowLeft,
  CircleCheck,
  CircleHelp,
  Clock,
  LoaderCircle,
  Send,
  SquarePen,
  TriangleAlert,
  Undo2,
} from 'lucide-react'
import { useNow } from 'basalt-ui'
import { useFormat } from 'basalt-ui/core/format'
import { Badge } from 'basalt-ui/ui/badge'
import { Button } from 'basalt-ui/ui/button'
import { Progress } from 'basalt-ui/ui/progress'
import type { SendState, TrackedSend } from './send.js'
import { named } from './text.js'

const TICK_MS = 200

export type SentCardProps = {
  send: TrackedSend
  /** The card stands in a reply box, so the way back is to the list. */
  reply: boolean
  /** Undo took the mail back: the draft opens in the card's place. */
  onUndone: () => void
  onOpenDraft: () => void
  onBack: () => void
  /** Without it there is no way to the sent mail. */
  onViewSent?: (() => void) | undefined
}

export function SentCard({
  send,
  reply,
  onUndone,
  onOpenDraft,
  onBack,
  onViewSent,
}: SentCardProps): ReactElement {
  const state = useSyncExternalStore(send.subscribe, send.read, send.read)
  const { stage } = state
  const root = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  /** The owner typed or clicked elsewhere since the card came. */
  const elsewhere = useRef(false)

  useEffect(() => {
    const mark = (event: Event): void => {
      if (!root.current?.contains(event.target as Node)) elsewhere.current = true
    }
    document.addEventListener('pointerdown', mark, true)
    document.addEventListener('keydown', mark, true)
    return () => {
      document.removeEventListener('pointerdown', mark, true)
      document.removeEventListener('keydown', mark, true)
    }
  }, [])

  const reopen = useRef(onOpenDraft)
  reopen.current = onOpenDraft
  useEffect(() => send.show(() => reopen.current()), [send])

  const undone = useRef(onUndone)
  undone.current = onUndone
  useEffect(() => {
    if (stage === 'cancelled') undone.current()
    if (stage === 'sent' && !elsewhere.current) back.current?.focus()
  }, [stage])

  const stuck = stage === 'failed' || stage === 'unconfirmed'
  return (
    <div ref={root} data-slot="sent-card" className="flex min-w-0 flex-col gap-3 text-sm">
      <div role="status" className="flex min-w-0 flex-col gap-1">
        <StateLine state={state} to={send.to} />
        <span className="truncate text-muted-foreground">
          {named(send.item.subject) ?? '(no subject)'}
        </span>
        {stuck && (
          <span className="text-muted-foreground">
            {named(state.reason) ??
              (stage === 'failed' ? 'The mail did not go out' : 'The mail may have left')}
          </span>
        )}
      </div>
      {stage === 'waiting' && <Countdown send={send} />}
      {stage === 'sent' && (
        <div className="flex flex-wrap gap-2">
          <Button ref={back} variant="primary" onClick={onBack}>
            <ArrowLeft />
            {reply ? 'Back to list' : 'Back to inbox'}
          </Button>
          {onViewSent !== undefined && (
            <Button variant="secondary" onClick={onViewSent}>
              <Send />
              View in Sent
            </Button>
          )}
        </div>
      )}
      {stuck && (
        <Button variant="secondary" className="self-start" onClick={onOpenDraft}>
          <SquarePen />
          Open draft
        </Button>
      )}
    </div>
  )
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }): ReactElement {
  return (
    <span className="flex min-w-0 items-center gap-2 font-medium">
      {icon}
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  )
}

function StateLine({ state, to }: { state: SendState; to: string | undefined }): ReactElement {
  const f = useFormat()
  const whom = to === undefined ? '' : ` to ${to}`
  if (state.stage === 'failed' || state.stage === 'unconfirmed') {
    const failed = state.stage === 'failed'
    return (
      <Line
        icon={
          <>
            {failed ? (
              <TriangleAlert aria-hidden className="size-icon shrink-0 text-muted-foreground" />
            ) : (
              <CircleHelp aria-hidden className="size-icon shrink-0 text-muted-foreground" />
            )}
            <Badge tone={failed ? 'bad' : 'warn'}>{failed ? 'Not sent' : 'Not confirmed'}</Badge>
          </>
        }
      >
        {to === undefined ? '' : `${failed ? 'To' : 'Mail to'} ${to}`}
      </Line>
    )
  }
  if (state.stage === 'sent') {
    const at = state.endedAt === undefined ? '' : ` · ${f.time(state.endedAt)}`
    return (
      <Line icon={<CircleCheck aria-hidden className="size-icon shrink-0 text-muted-foreground" />}>
        {`Sent${whom}${at}`}
      </Line>
    )
  }
  const waiting = state.stage === 'waiting'
  return (
    <Line
      icon={
        waiting ? (
          <Clock aria-hidden className="size-icon shrink-0 text-muted-foreground" />
        ) : (
          <LoaderCircle
            aria-hidden
            className="size-icon shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
          />
        )
      }
    >
      {`Sending${whom}`}
    </Line>
  )
}

/** Undo with the seconds left, over a line that runs out with them. */
function Countdown({ send }: { send: TrackedSend }): ReactElement {
  const now = useNow(TICK_MS)
  const due = Date.parse(send.item.sendAt)
  const [whole] = useState(() => Math.max(1, due - Date.now()))
  const left = Math.max(0, due - Math.max(now.valueOf(), due - whole))
  return (
    <div className="flex flex-col gap-3">
      <div className="motion-reduce:**:transition-none">
        <Progress aria-label="Time left to undo" tone="neutral" value={(left / whole) * 100} />
      </div>
      <Button variant="secondary" className="self-start" onClick={() => void send.undo()}>
        <Undo2 />
        {`Undo · ${Math.ceil(left / 1000)} s`}
      </Button>
    </div>
  )
}
