// What the conformance suites share: the harness, the assertions and the mailbox. Not exported by the package.

import type { ConversationPage, MailSource } from './source.js'
import type { Conversation, ConversationRow, MailData, Message } from './types.js'

export interface ConformanceHarness {
  source: MailSource
  /** Moves the source's clock forward. */
  advance: (ms: number) => void | Promise<void>
}

export interface ConformanceCase {
  name: string
  run: () => Promise<void>
}

export type Body = (harness: ConformanceHarness, data: MailData) => Promise<void>

/** Turns named bodies into cases, each on a fresh source. */
export function cases(
  list: [name: string, body: Body, data?: () => MailData][],
  make: (data: MailData) => ConformanceHarness | Promise<ConformanceHarness>,
): ConformanceCase[] {
  return list.map(([name, body, data = mailbox]) => ({
    name,
    run: async () => body(await make(data()), data()),
  }))
}

export function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** JSON with sorted keys: a source may build its objects in any order. */
export function show(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  )
}

export function equal(actual: unknown, expected: unknown, what: string): void {
  check(show(actual) === show(expected), `${what}: expected ${show(expected)}, got ${show(actual)}`)
}

/** Runs `action` and expects a MailError of `code`. */
export async function fails(
  action: () => Promise<unknown>,
  code: string,
  what: string,
): Promise<void> {
  let error: unknown
  try {
    await action()
  } catch (caught) {
    error = caught
  }
  check(error !== undefined, `${what}: expected ${code}, but it succeeded`)
  const actual = (error as { code?: unknown }).code
  check(actual === code, `${what}: expected ${code}, got ${show(actual)} (${String(error)})`)
}

export function ids(page: ConversationPage): string[] {
  return page.items.map((row) => row.id)
}

export const OWNER = { name: 'Robin Vale', address: 'robin@example.com' }

export function message(id: string, row: ConversationRow, change: Partial<Message> = {}): Message {
  return {
    id,
    from: row.from,
    to: [OWNER],
    cc: [],
    at: row.at,
    text: row.snippet,
    html: null,
    blockedImages: 0,
    outgoing: false,
    quoted: [],
    attachments: [],
    ...change,
  }
}

/** A conversation of one plain message, in the lane people and the state new unless `change` says otherwise. */
export function conversation(
  id: string,
  at: string,
  change: Partial<ConversationRow> = {},
): Conversation {
  const row: ConversationRow = {
    id,
    accountId: 'work',
    subject: `Subject of ${id}`,
    snippet: `Opening of ${id}`,
    from: { name: 'Kim Harbour', address: 'kim@example.org' },
    count: 1,
    unread: false,
    starred: false,
    hasAttachments: false,
    at,
    lane: 'people',
    folder: 'inbox',
    state: 'new',
    setBy: 'rule',
    insight: null,
    ...change,
  }
  return { row, messages: [message(`${id}-1`, row)], links: [], draftId: null }
}

/** One conversation with every field in use. */
export function fullConversation(): Conversation {
  const { row } = conversation('offer', '2026-03-05T10:00:00.000Z', {
    subject: 'Harbour offer',
    snippet: 'The revised figures are attached',
    count: 2,
    unread: true,
    starred: true,
    hasAttachments: true,
    state: 'todo',
    setBy: 'model',
    insight: {
      ask: 'Confirm the revised figures',
      summary: 'Kim sent a second offer',
      due: '2026-03-12',
      facts: [{ label: 'Total', value: '1,200 EUR' }],
    },
  })
  const text = 'The revised figures are attached.\n> Could you lower the marzipan share?'
  return {
    row,
    messages: [
      message('offer-1', row, {
        from: OWNER,
        to: [row.from],
        at: '2026-03-04T09:00:00.000Z',
        text: 'Could you lower the marzipan share?',
        outgoing: true,
      }),
      message('offer-2', row, {
        cc: [{ name: null, address: 'desk@example.org' }],
        text,
        html: '<p>The revised figures are attached.</p>',
        blockedImages: 2,
        quoted: [[text.indexOf('>'), text.length]],
        attachments: [
          {
            id: 'file-1',
            name: 'offer.pdf',
            type: 'application/pdf',
            size: 2048,
            href: 'https://example.com/files/file-1',
          },
          {
            id: 'file-2',
            name: 'logo.png',
            type: 'image/png',
            size: 512,
            href: null,
            cid: 'logo@example.org',
          },
        ],
      }),
    ],
    links: [
      {
        kind: 'task',
        ref: 'task-7',
        href: 'https://example.com/tasks/7',
        title: 'Check the offer',
      },
      { kind: 'document', ref: 'doc-3', href: 'https://example.com/documents/3', title: '' },
    ],
    draftId: 'draft-1',
  }
}

/** Every lane and state in two accounts, not in list order; b-tie and a-tie share one time. */
export function mailbox(): MailData {
  return {
    accounts: [
      { id: 'work', address: OWNER.address, health: 'ok', syncedAt: '2026-03-06T09:00:00.000Z' },
      { id: 'home', address: 'robin@example.net', health: 'reauth', syncedAt: null },
    ],
    conversations: [
      conversation('receipt', '2026-03-01T08:00:00.000Z', { lane: 'records', state: null }),
      conversation('b-tie', '2026-03-03T08:00:00.000Z', { state: 'waiting' }),
      fullConversation(),
      conversation('digest', '2026-03-04T08:00:00.000Z', {
        accountId: 'home',
        lane: 'reading',
        state: null,
        unread: true,
      }),
      conversation('a-tie', '2026-03-03T08:00:00.000Z', { state: 'done', folder: 'archive' }),
      conversation('advert', '2026-03-06T08:00:00.000Z', {
        accountId: 'home',
        lane: 'noise',
        state: null,
        unread: true,
      }),
      conversation('later', '2026-03-02T08:00:00.000Z', {
        accountId: 'home',
        state: 'snoozed',
        snoozeUntil: '2999-01-01T08:00:00.000Z',
        setBy: 'owner',
      }),
      conversation('hello', '2026-03-02T09:00:00.000Z', {
        accountId: 'home',
        from: { name: 'Noor Quill', address: 'noor@example.net' },
        unread: true,
      }),
    ],
    senders: [
      {
        address: 'kim@example.org',
        route: 'todo',
        images: false,
        isNew: false,
        undecided: false,
      },
      { address: 'noor@example.net', route: null, images: false, isNew: true, undecided: true },
    ],
    lists: [
      {
        id: 'digest.example.org',
        name: 'Digest',
        followed: true,
        count30d: 1,
        conversationIds: ['digest'],
      },
    ],
  }
}

/** The ids of `mailbox()` in list order. */
export const IN_ORDER = ['advert', 'offer', 'digest', 'a-tie', 'b-tie', 'hello', 'later', 'receipt']
