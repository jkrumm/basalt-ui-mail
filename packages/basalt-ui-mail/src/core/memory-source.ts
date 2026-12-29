// A MailSource over plain data: the reference the conformance suite is proven on, and the source of tests and
// demos. The write rules are in memory-actions.ts.

import { clone, createMemoryWrites, pageSize } from './memory-actions.js'
import type { MemoryControls, SendEnd } from './memory-actions.js'
import { matchesQuery } from './query.js'
import { DEFAULT_LIMIT, MailError } from './source.js'
import type { ConversationPage, Counts, ListOptions, MailSource } from './source.js'
import type { Conversation, ConversationRow, MailData, Message } from './types.js'

export interface MemorySourceOptions {
  /** Copied: the source never changes the caller's object. */
  data: MailData
  /** The clock in epoch milliseconds, default `Date.now`. */
  now?: () => number
  /** Whether the owner has unlocked, default always; without it `send` rejects with `session-required`. */
  session?: () => boolean
  /**
   * What a queued mail ends as when its send time comes, default `sent`. A `failed` or `unconfirmed` one keeps its
   * draft and adds no message, so a demo or a test can show both.
   */
  outcome?: SendEnd
}

/** A place in the list order: a row's time in epoch milliseconds and its id. */
type Position = [at: number, id: string]

function positionOf({ row: { at, id } }: Conversation): Position {
  return [Date.parse(at), id]
}

function compare([atA, idA]: Position, [atB, idB]: Position): number {
  if (atA !== atB) return atB - atA
  if (idA === idB) return 0
  return idA < idB ? -1 : 1
}

function parseCursor(cursor: string): Position {
  let value: unknown
  try {
    value = JSON.parse(cursor)
  } catch {
    // Refused below, with everything else that is no position.
  }
  if (Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'string') {
    return [value[0], value[1]]
  }
  throw new MailError('invalid', 'the cursor is not one this source gave out')
}

type Listed = { conversation: Conversation; position: Position; sent?: Message }

/** Where a conversation stands in a listing; null where a `sent` listing leaves it out. */
function listed(conversation: Conversation, sentOnly: boolean): Listed | null {
  if (!sentOnly) return { conversation, position: positionOf(conversation) }
  const sent = conversation.messages
    .filter((message) => message.outgoing)
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1)
  if (sent === undefined) return null
  return { conversation, position: [Date.parse(sent.at), conversation.row.id], sent }
}

/** Whether a row is in its lane's list without a search: what left the inbox stays only among people. */
function inLane({ lane, folder }: ConversationRow): boolean {
  return lane === 'people' || folder === 'inbox'
}

function count(entries: readonly Conversation[]): Counts {
  const counts: Counts = {
    lanes: { people: 0, reading: 0, records: 0, noise: 0 },
    states: { new: 0, todo: 0, waiting: 0, snoozed: 0, done: 0 },
    unread: { people: 0, reading: 0, records: 0, noise: 0 },
  }
  for (const { row } of entries) {
    const { lane, state, unread } = row
    if (state !== null) counts.states[state] += 1
    if (!inLane(row)) continue
    counts.lanes[lane] += 1
    if (unread) counts.unread[lane] += 1
  }
  return counts
}

export function createMemorySource(options: MemorySourceOptions): MailSource & MemoryControls {
  const data = clone(options.data)
  const { tick, draftId, sentBy, ...writes } = createMemoryWrites({
    data,
    now: options.now ?? Date.now,
    session: options.session ?? (() => true),
    outcome: options.outcome ?? 'sent',
  })

  const list = async (filter: ListOptions = {}): Promise<ConversationPage> => {
    const { lane, state, account, query = '', sent = false } = filter
    const size = pageSize(filter.limit ?? DEFAULT_LIMIT)
    const after = filter.cursor === undefined ? null : parseCursor(filter.cursor)
    tick()

    const inAccount = data.conversations.filter(
      ({ row }) => account === undefined || row.accountId === account,
    )
    const rest = inAccount
      .flatMap((conversation) => listed(conversation, sent) ?? [])
      .filter(({ conversation: { row, messages }, position }) => {
        return (
          (after === null || compare(position, after) > 0) &&
          (lane === undefined || row.lane === lane) &&
          (lane === undefined || sent || query.trim() !== '' || inLane(row)) &&
          (state === undefined || row.state === state) &&
          matchesQuery(row, messages, query)
        )
      })
      .toSorted((a, b) => compare(a.position, b.position))
    const page = rest.slice(0, size)
    const last = page.at(-1)
    return {
      items: page.map(({ conversation: { row }, sent: mail }) =>
        clone(
          mail === undefined
            ? row
            : {
                ...row,
                sent: { at: mail.at, to: [...mail.to, ...mail.cc], outboxIds: sentBy(row.id) },
              },
        ),
      ),
      next: last !== undefined && rest.length > size ? JSON.stringify(last.position) : null,
      counts: count(inAccount),
    }
  }

  const conversation = async (id: string): Promise<Conversation> => {
    tick()
    const found = data.conversations.find((item) => item.row.id === id)
    if (found === undefined) throw new MailError('not-found', `no conversation ${id}`)
    const allowed = new Set(
      data.senders.filter((item) => item.images).map((item) => item.address.toLowerCase()),
    )
    const messages = found.messages.map((message) =>
      allowed.has(message.from.address.toLowerCase()) ? { ...message, blockedImages: 0 } : message,
    )
    return clone({ ...found, messages, draftId: draftId(found) })
  }

  return {
    ...writes,
    accounts: async () => clone(data.accounts),
    list,
    conversation,
  }
}
