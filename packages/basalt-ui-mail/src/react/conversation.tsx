/**
 * `ConversationView`: one conversation in the reader. The subject with at most one tag (`due Fri`, else `asks you`), the
 * actions (Reply with its menu, Done, Snooze, and Task where given), the earlier messages behind a count, the latest
 * message open, and the reply under the thread. An HTML body shows in `HtmlFrame`; a text body folds its quoted
 * parts behind a disclosure. It takes the
 * conversation and callbacks and fetches nothing.
 */
import { useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Archive, Check, Clock, ListTodo } from 'lucide-react'
import { MailThread } from 'basalt-ui/cards'
import type { MailMessage } from 'basalt-ui/cards'
import type { CalendarDate, Format } from 'basalt-ui/core/format'
import { useFormat } from 'basalt-ui/core/format'
import { Heading } from 'basalt-ui/page'
import { Badge } from 'basalt-ui/ui/badge'
import { Button } from 'basalt-ui/ui/button'
import { Menu, MenuContent, MenuItem, MenuTrigger } from 'basalt-ui/ui/menu'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import type { Attachment, Conversation, Insight, Message } from '../core/types.js'
import { HtmlFrame } from './html-frame.js'
import type { HtmlFrameProps } from './html-frame.js'
import { keyed } from './keys.js'
import type { MailKey } from './keys.js'
import { SnoozeMenu } from './snooze.js'
import { addressLine, named } from './text.js'

export type ReplyMode = 'reply' | 'replyAll' | 'forward'

type MailAttachment = NonNullable<MailMessage['attachments']>[number]

export type ConversationViewProps = {
  conversation: Conversation
  /** The owner's address, left out of the reply-all count. Omit it and Reply all needs two addresses beyond the sender, as one may be the owner's. */
  me?: string | null | undefined
  /** Omit it and there is no Reply: a mail that is only read. */
  onReply?: ((mode: ReplyMode) => void) | undefined
  /** Omit it and the action is absent: the mail is done already. */
  onDone?: (() => void) | undefined
  /** What the Done button says and draws; a newsletter's Done is Archive. Default Done. */
  doneLabel?: 'Done' | 'Archive' | undefined
  /** The picked moment as an ISO 8601 instant. Omit it and the action is absent: only the lane people carries a state. */
  onSnooze?: ((until: string) => void) | undefined
  /** Shows the Task action. Omit it and the action is absent. */
  onTask?: (() => void) | undefined
  /** The caller's own actions, after the built-in ones. */
  more?: ReactNode
  /** The reply under the thread: its buttons, or an open composer. */
  reply?: ReactNode
  /** Draws a message's body in place of the built-in one. */
  renderBody?: ((message: Message) => ReactNode) | undefined
  /** Asks the source for the images of a message's sender. Without it blocked images have no button. */
  onShowImages?: ((message: Message) => void) | undefined
  /** The origin of the source's image proxy. Without it no remote image loads in an HTML body. */
  imageOrigin?: string | undefined
  /** A key pressed over an HTML body. Without it the key is dispatched on the frame element. */
  onKey?: HtmlFrameProps['onKey']
  /** The clock for the snooze presets. Default the current time. */
  now?: Date | number | undefined
  /** Names the mail keys in the tooltips, for a caller that binds them. */
  keys?: boolean | undefined
  /** Controls the snooze menu. Omit it and the view holds it. */
  snoozing?: boolean | undefined
  onSnoozingChange?: ((open: boolean) => void) | undefined
  /** The level of the subject's heading; 2 below a page's own title. Default 1. */
  headingLevel?: 1 | 2 | undefined
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** The one tag a subject carries: its due day, else that the mail asks something of the owner. */
function tagOf(
  insight: Insight | null,
  f: Format,
): { label: string; tone: 'warn' | 'accent' } | null {
  if (insight?.due && ISO_DAY.test(insight.due)) {
    return { label: `due ${f.date(insight.due as CalendarDate, 'weekday')}`, tone: 'warn' }
  }
  if (insight?.ask) return { label: 'asks you', tone: 'accent' }
  return null
}

/** Addresses on the latest mail that are neither the other side nor the owner. */
function othersOn(conversation: Conversation, me: string | null | undefined): number {
  const last = conversation.messages.at(-1)
  if (last === undefined) return 0
  const left = new Set(
    [conversation.row.from.address, me ?? ''].map((address) => address.toLowerCase()),
  )
  const others = new Set(
    [...last.to, ...last.cc]
      .map((entry) => entry.address.toLowerCase())
      .filter((address) => !left.has(address)),
  )
  return others.size
}

/** The extension, upper-cased, as a file's kind; FILE where it has none. */
function kindOf(name: string): string {
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1) : ''
  return extension !== '' && extension.length <= 5 ? extension.toUpperCase() : 'FILE'
}

function fileOf(attachment: Attachment): MailAttachment {
  return {
    id: attachment.id,
    name: attachment.name,
    kind: kindOf(attachment.name),
    size: attachment.size,
    href: attachment.href ?? undefined,
  }
}

type Segment = { text: string; quoted: boolean }

/** The text cut at its quoted ranges, in order. Ranges are clamped to the text and to one another. */
function segmentsOf(text: string, quoted: readonly [start: number, end: number][]): Segment[] {
  const out: Segment[] = []
  let cursor = 0
  for (const [start, end] of quoted) {
    const from = Math.min(Math.max(start, cursor), text.length)
    const to = Math.min(Math.max(end, from), text.length)
    if (from > cursor) out.push({ text: text.slice(cursor, from), quoted: false })
    if (to > from) out.push({ text: text.slice(from, to), quoted: true })
    cursor = to
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), quoted: false })
  return out.filter((segment) => segment.text.trim() !== '')
}

/** A text body: its quoted parts hidden behind a disclosure, the rest drawn at a readable measure. */
function TextBody({ message }: { message: Message }): ReactElement {
  const [quotedOpen, setQuotedOpen] = useState(false)
  const segments = segmentsOf(message.text, message.quoted)
  if (!segments.some((segment) => segment.quoted)) {
    return (
      <p className="m-0 max-w-prose text-sm/6 whitespace-pre-line text-foreground">
        {message.text}
      </p>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {segments.map((segment, index) => {
        if (segment.quoted && !quotedOpen) return null
        return (
          <p
            key={index}
            className={
              segment.quoted
                ? 'm-0 max-w-prose text-sm/6 whitespace-pre-line text-muted-foreground'
                : 'm-0 max-w-prose text-sm/6 whitespace-pre-line text-foreground'
            }
          >
            {segment.text}
          </p>
        )
      })}
      <Button
        variant="link"
        size="sm"
        className="self-start"
        aria-expanded={quotedOpen}
        onClick={() => setQuotedOpen((open) => !open)}
      >
        {quotedOpen ? 'Hide quoted text' : 'Show quoted text'}
      </Button>
    </div>
  )
}

type BodyProps = Pick<
  ConversationViewProps,
  'renderBody' | 'onShowImages' | 'imageOrigin' | 'onKey'
>

function bodyOf(
  message: Message,
  { renderBody, onShowImages, imageOrigin, onKey }: BodyProps,
): ReactNode {
  if (renderBody) return renderBody(message)
  if (message.html === null) return <TextBody message={message} />
  return (
    <HtmlFrame
      key={message.id}
      html={message.html}
      title={`Message from ${named(message.from.name) ?? message.from.address}`}
      blockedImages={message.blockedImages}
      onShowImages={onShowImages && (() => onShowImages(message))}
      imageOrigin={imageOrigin}
      onKey={onKey}
    />
  )
}

function mailOf(message: Message, body: BodyProps): MailMessage {
  return {
    id: message.id,
    from: { name: named(message.from.name) ?? message.from.address, address: message.from.address },
    to: addressLine([
      ['to', message.to],
      ['Cc', message.cc],
    ]),
    at: new Date(message.at),
    body: message.text,
    content: bodyOf(message, body),
    attachments: message.attachments.map(fileOf),
  }
}

function Chevron(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" className="size-icon" fill="none" aria-hidden="true">
      <path
        d="M4 6l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ConversationView({
  conversation,
  me,
  onReply,
  onDone,
  doneLabel = 'Done',
  onSnooze,
  onTask,
  more,
  reply,
  renderBody,
  onShowImages,
  imageOrigin,
  onKey,
  now,
  headingLevel = 1,
  keys = false,
  snoozing: heldSnoozing,
  onSnoozingChange,
}: ConversationViewProps): ReactElement {
  const f = useFormat()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [ownSnoozing, setOwnSnoozing] = useState(false)
  const snoozing = heldSnoozing ?? ownSnoozing
  const setSnoozing = (open: boolean): void => {
    setOwnSnoozing(open)
    onSnoozingChange?.(open)
  }
  const tip = (label: string, key: MailKey, button: ReactElement): ReactElement =>
    keys ? <Tooltip label={keyed(label, key)}>{button}</Tooltip> : button
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)

  const { row, messages } = conversation
  const subject = row.subject.trim() === '' ? '(no subject)' : row.subject
  const tag = tagOf(row.insight, f)
  const latest = messages.at(-1)
  const earlier = messages.length - 1
  const showEarlier = expanded === row.id
  const shown = showEarlier ? messages : messages.slice(-1)

  return (
    <div data-slot="conversation-view" className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <Heading level={headingLevel} size="headline" className="min-w-0 flex-1">
          {subject}
        </Heading>
        {tag !== null && <Badge tone={tag.tone}>{tag.label}</Badge>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onReply !== undefined && (
          <>
            {tip(
              'Reply',
              'reply',
              <Button variant="primary" onClick={() => onReply('reply')}>
                Reply
              </Button>,
            )}
            <Menu>
              <Tooltip
                label={keys ? keyed('Reply options', 'replyAll', 'forward') : 'Reply options'}
              >
                <span className="inline-flex">
                  <MenuTrigger render={<Button variant="secondary" aria-label="Reply options" />}>
                    <Chevron />
                  </MenuTrigger>
                </span>
              </Tooltip>
              <MenuContent>
                {/* Without the owner's address one of the others may be the owner. */}
                {othersOn(conversation, me) > (me ? 0 : 1) && (
                  <MenuItem onClick={() => onReply('replyAll')}>Reply all</MenuItem>
                )}
                <MenuItem onClick={() => onReply('forward')}>Forward</MenuItem>
              </MenuContent>
            </Menu>
          </>
        )}
        {onDone !== undefined &&
          tip(
            doneLabel,
            'done',
            <Button variant="secondary" onClick={onDone}>
              {doneLabel === 'Archive' ? <Archive /> : <Check />}
              {doneLabel}
            </Button>,
          )}
        {onSnooze !== undefined &&
          tip(
            'Snooze',
            'snooze',
            <Button
              variant="secondary"
              ref={setAnchor}
              aria-haspopup="dialog"
              aria-expanded={snoozing}
              onClick={() => setSnoozing(true)}
            >
              <Clock />
              Snooze
            </Button>,
          )}
        {onTask !== undefined &&
          tip(
            'Task',
            'task',
            <Button variant="secondary" onClick={onTask}>
              <ListTodo />
              Task
            </Button>,
          )}
        {more}
      </div>
      {onSnooze !== undefined && (
        <SnoozeMenu
          open={snoozing}
          onOpenChange={setSnoozing}
          anchor={anchor}
          now={now}
          onSnooze={onSnooze}
        />
      )}

      {earlier > 0 && !showEarlier && (
        <Button variant="link" size="sm" className="self-start" onClick={() => setExpanded(row.id)}>
          {`${earlier} earlier ${earlier === 1 ? 'message' : 'messages'}`}
        </Button>
      )}
      {latest !== undefined && (
        <div className="flex min-w-0 flex-col gap-3">
          {/* Keyed so a new latest message opens. The reply stays outside: its composer and card live on. */}
          <MailThread
            key={`${row.id}:${latest.id}`}
            label={subject}
            messages={shown.map((message) =>
              mailOf(message, { renderBody, onShowImages, imageOrigin, onKey }),
            )}
          />
          {reply}
        </div>
      )}
    </div>
  )
}
