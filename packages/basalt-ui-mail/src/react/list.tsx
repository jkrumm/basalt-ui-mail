/**
 * `ConversationList`: a mailbox's conversations as rows of sender, time, subject and one line of what the mail
 * asks (or says, or its opening words), with Done and Snooze on each row. It takes rows and callbacks and fetches
 * nothing. `groups="inbox"` files the rows under the sticky headers New and To do; `groups="none"` keeps the
 * period headers of `MailList`.
 */
import type { ReactElement, ReactNode } from 'react'
import type { IconComponent } from 'basalt-ui/core/ports'
import type { MailItem, MailListProps } from 'basalt-ui/cards'
import { MailList } from 'basalt-ui/cards'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import { VirtualList } from 'basalt-ui/ui/virtual-list'
import type { ConversationRow, SentMail } from '../core/types.js'
import { keyed } from './keys.js'
import { named as text, recipientLine } from './text.js'

export type ConversationListProps = {
  /** The folder the list shows: named for assistive tech and in its load error. Default `Conversations`. */
  label?: string | undefined
  rows: readonly ConversationRow[]
  /** `inbox` files each row under New or To do; `none` under the period headers. Default `none`. */
  groups?: 'inbox' | 'none' | undefined
  /** The row shown in the reader. */
  activeId?: string | null | undefined
  /** A click, Enter or Space on a row. */
  onOpen: (id: string) => void
  /** Omit it and the rows have no Done. */
  onDone?: ((id: string) => void) | undefined
  /** What a row's Done is called and draws; a newsletter's Done is Archive. Default Done. */
  doneLabel?: 'Done' | 'Archive' | undefined
  /** Omit it and the rows have no Snooze: only the lane people carries a state. */
  onSnooze?: ((id: string) => void) | undefined
  hasMore?: boolean | undefined
  onLoadMore?: (() => void) | undefined
  /** The reading time the period headers are read against. */
  now: Date | number
  phase?: MailListProps['phase']
  /** The cause shown when there are no rows; `MailList`'s own text when omitted. */
  emptyText?: string | undefined
  /** Names the mail keys in the tooltips, for a caller that binds them. */
  keys?: boolean | undefined
}

type RowAction = NonNullable<MailListProps['actions']>[number]

const TODO = { id: 'todo', label: 'To do' }
const NEW = { id: 'new', label: 'New' }

/** Why a row offers no Snooze. */
const PEOPLE_ONLY = 'Only mail from people can be snoozed'

const isToDo = (row: ConversationRow): boolean => row.state === 'todo'

/** The line a row carries: what the mail asks, else its summary, else its opening words. */
function lineOf(row: ConversationRow): string {
  return text(row.insight?.ask) ?? text(row.insight?.summary) ?? row.snippet
}

/** A row of a sent listing names who the owner wrote to, and when. */
function sentItem(row: ConversationRow, { at, to }: SentMail): MailItem {
  const [first] = to
  const line = recipientLine(to)
  return {
    id: row.id,
    // The face takes its initials from the first recipient alone; the row prints "To" before the line.
    from:
      first === undefined || line === undefined
        ? { name: 'No recipient' }
        : { name: text(first.name) ?? first.address, label: `To ${line}` },
    subject: text(row.subject) ?? '(no subject)',
    snippet: row.snippet,
    at: new Date(at),
  }
}

function toItem(row: ConversationRow): MailItem {
  if (row.sent !== undefined) return sentItem(row, row.sent)
  return {
    id: row.id,
    from: { name: text(row.from.name) ?? row.from.address },
    subject: text(row.subject) ?? '(no subject)',
    snippet: lineOf(row),
    at: new Date(row.at),
    strong: row.state === 'new' || (row.state === null && row.unread),
  }
}

/** A glyph in a 24-unit box, named by a tooltip: the icon carries no text of its own. */
export function iconAction(label: string, paths: ReactNode): IconComponent {
  return function RowIcon({ className, size, 'aria-hidden': hidden }) {
    return (
      <Tooltip label={label}>
        <span className="inline-flex">
          <svg
            viewBox="0 0 24 24"
            width={size ?? '1em'}
            height={size ?? '1em'}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden={hidden}
          >
            {paths}
          </svg>
        </span>
      </Tooltip>
    )
  }
}

const DONE = <path d="M20 6 9 17l-5-5" />
const SNOOZE = (
  <>
    <circle cx="12" cy="13" r="8" />
    <path d="M12 9v4l2.5 2.5" />
  </>
)
const ARCHIVE = (
  <>
    <rect x="2" y="3" width="20" height="5" rx="1" />
    <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4" />
  </>
)
const ICONS = {
  Done: iconAction('Done', DONE),
  Archive: iconAction('Archive', ARCHIVE),
  snooze: iconAction('Snooze', SNOOZE),
}
const KEYED_ICONS: typeof ICONS = {
  Done: iconAction(keyed('Done', 'done'), DONE),
  Archive: iconAction(keyed('Archive', 'done'), ARCHIVE),
  snooze: iconAction(keyed('Snooze', 'snooze'), SNOOZE),
}

export function ConversationList({
  label = 'Conversations',
  rows,
  groups = 'none',
  activeId = null,
  onOpen,
  onDone,
  doneLabel = 'Done',
  onSnooze,
  hasMore,
  onLoadMore,
  now,
  phase,
  emptyText,
  keys = false,
}: ConversationListProps): ReactElement {
  const icons = keys ? KEYED_ICONS : ICONS
  const inbox = groups === 'inbox'
  const ordered = inbox ? [...rows.filter((row) => !isToDo(row)), ...rows.filter(isToDo)] : rows
  const groupById = new Map(rows.map((row) => [row.id, isToDo(row) ? TODO : NEW] as const))
  const stateless = new Set(rows.filter((row) => row.state === null).map((row) => row.id))
  const actions: RowAction[] = []
  if (onDone) {
    const run: RowAction['run'] = (item) => onDone(item.id)
    actions.push({ id: 'done', label: doneLabel, icon: icons[doneLabel], run })
  }
  if (onSnooze) {
    const run: RowAction['run'] = (item) => onSnooze(item.id)
    // A list of every lane also holds rows that carry no state, which nothing can put off.
    const enabled = (item: MailItem) => !stateless.has(item.id) || PEOPLE_ONLY
    actions.push({ id: 'snooze', label: 'Snooze', icon: icons.snooze, run, enabled })
  }

  return (
    <MailList
      label={label}
      items={ordered.map(toItem)}
      now={now}
      active={activeId}
      onActiveChange={onOpen}
      actions={actions}
      // Toward the end side is Done, toward the start side Snooze; a list without the action does not swipe there.
      swipe={{ start: { action: 'done', tone: 'good' }, end: 'snooze' }}
      groupOf={inbox ? (item) => groupById.get(item.id) ?? NEW : undefined}
      hasMore={hasMore}
      onLoadMore={onLoadMore}
      phase={phase}
      empty={emptyText === undefined ? undefined : { cause: emptyText }}
      virtual={VirtualList}
    />
  )
}
