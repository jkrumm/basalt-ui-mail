// A MailSource over plain data: the reference the conformance suite is proven on, and the source of tests and
// demos. It reads; every write rejects with `unsupported`.

import { matchesQuery } from './query.js'
import { DEFAULT_LIMIT, MAX_LIMIT, MailError } from './source.js'
import type { ConversationPage, Counts, ListOptions, MailSource } from './source.js'
import type { Conversation, MailData } from './types.js'

export interface MemorySourceOptions {
  /** Copied: the source never changes the caller's object. */
  data: MailData
  /** The clock in epoch milliseconds, default `Date.now`. No read depends on it; it is there for the writes. */
  now?: () => number
}

/** A place in the list order: a row's time in epoch milliseconds and its id. */
type Position = [at: number, id: string]

interface Entry {
  position: Position
  conversation: Conversation
}

// Every supported runtime has it, but the core is typed without DOM and Node.
const { structuredClone: clone } = globalThis as unknown as {
  structuredClone: <T>(value: T) => T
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

function pageSize(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new MailError('invalid', `a limit is a whole number from 1, not ${limit}`)
  }
  return Math.min(limit, MAX_LIMIT)
}

function count(entries: readonly Entry[]): Counts {
  const counts: Counts = {
    lanes: { people: 0, reading: 0, records: 0, noise: 0 },
    states: { new: 0, todo: 0, waiting: 0, snoozed: 0, done: 0 },
    unread: { people: 0, reading: 0, records: 0, noise: 0 },
  }
  for (const { conversation } of entries) {
    const { lane, state, unread } = conversation.row
    counts.lanes[lane] += 1
    if (state !== null) counts.states[state] += 1
    if (unread) counts.unread[lane] += 1
  }
  return counts
}

async function unsupported(): Promise<never> {
  throw new MailError('unsupported', 'the memory source only reads')
}

export function createMemorySource(options: MemorySourceOptions): MailSource {
  const data = clone(options.data)
  const entries = data.conversations
    .map((conversation): Entry => {
      const { at, id } = conversation.row
      return { position: [Date.parse(at), id], conversation }
    })
    .toSorted((a, b) => compare(a.position, b.position))

  const list = async (filter: ListOptions = {}): Promise<ConversationPage> => {
    const { lane, state, account, query = '' } = filter
    const size = pageSize(filter.limit ?? DEFAULT_LIMIT)
    const after = filter.cursor === undefined ? null : parseCursor(filter.cursor)

    const inAccount = entries.filter(
      ({ conversation }) => account === undefined || conversation.row.accountId === account,
    )
    const rest = inAccount.filter(
      ({ position, conversation: { row, messages } }) =>
        (after === null || compare(position, after) > 0) &&
        (lane === undefined || row.lane === lane) &&
        (state === undefined || row.state === state) &&
        matchesQuery(row, messages, query),
    )
    const page = rest.slice(0, size)
    const last = page.at(-1)
    return {
      items: page.map(({ conversation }) => clone(conversation.row)),
      next: last !== undefined && rest.length > size ? JSON.stringify(last.position) : null,
      counts: count(inAccount),
    }
  }

  const conversation = async (id: string): Promise<Conversation> => {
    const found = entries.find((entry) => entry.conversation.row.id === id)
    if (found === undefined) throw new MailError('not-found', `no conversation ${id}`)
    return clone(found.conversation)
  }

  return {
    accounts: async () => clone(data.accounts),
    list,
    conversation,
    act: unsupported,
    undo: unsupported,
    classify: unsupported,
    draft: { save: unsupported, get: unsupported, discard: unsupported },
    attachment: { add: unsupported, remove: unsupported },
    send: unsupported,
    outbox: unsupported,
    senders: { get: unsupported, set: unsupported, list: unsupported },
    lists: { get: unsupported, follow: unsupported },
    suggest: unsupported,
    link: unsupported,
    unlink: unsupported,
    // Without writes nothing ever changes, so there is no listener to keep.
    watch: () => () => undefined,
  }
}
