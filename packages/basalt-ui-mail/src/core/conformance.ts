// The reading rules every MailSource keeps, as cases a source's test file registers: `test(c.name, c.run)`. It
// imports no test runner (the core may not import `bun:test`); `run` throws an Error on a failure.

import type { ConversationPage, ListOptions, MailSource } from './source.js'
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

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** JSON with sorted keys: a source may build its objects in any order. */
function show(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  )
}

function equal(actual: unknown, expected: unknown, what: string): void {
  check(show(actual) === show(expected), `${what}: expected ${show(expected)}, got ${show(actual)}`)
}

/** Runs `action` and expects a MailError of `code`. */
async function fails(action: () => Promise<unknown>, code: string, what: string): Promise<void> {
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

function ids(page: ConversationPage): string[] {
  return page.items.map((row) => row.id)
}

const OWNER = { name: 'Robin Vale', address: 'robin@example.com' }

function message(id: string, row: ConversationRow, change: Partial<Message> = {}): Message {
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
function conversation(id: string, at: string, change: Partial<ConversationRow> = {}): Conversation {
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
    state: 'new',
    setBy: 'rule',
    insight: null,
    ...change,
  }
  return { row, messages: [message(`${id}-1`, row)], links: [], draftId: null }
}

/** One conversation with every field in use. */
function fullConversation(): Conversation {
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
function mailbox(): MailData {
  return {
    accounts: [
      { id: 'work', address: OWNER.address, health: 'ok' },
      { id: 'home', address: 'robin@example.net', health: 'reauth' },
    ],
    conversations: [
      conversation('receipt', '2026-03-01T08:00:00.000Z', { lane: 'records', state: null }),
      conversation('b-tie', '2026-03-03T08:00:00.000Z', { state: 'waiting' }),
      fullConversation(),
      conversation('digest', '2026-03-04T08:00:00.000Z', {
        accountId: 'home',
        lane: 'reading',
        unread: true,
      }),
      conversation('a-tie', '2026-03-03T08:00:00.000Z', { state: 'done' }),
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
const IN_ORDER = ['advert', 'offer', 'digest', 'a-tie', 'b-tie', 'hello', 'later', 'receipt']

const TOTAL = 230

/** `TOTAL` conversations, seven to a minute, so that pages break inside a run of equal times. */
function longMailbox(): MailData {
  const start = Date.parse('2026-03-01T00:00:00.000Z')
  return {
    ...mailbox(),
    lists: [],
    conversations: Array.from({ length: TOTAL }, (_, index) =>
      conversation(
        `c${String(index).padStart(3, '0')}`,
        new Date(start - Math.floor(index / 7) * 60_000).toISOString(),
      ),
    ),
  }
}

type Body = (harness: ConformanceHarness, data: MailData) => Promise<void>

const CASES: [name: string, body: Body, data?: () => MailData][] = [
  [
    'accounts',
    async ({ source }, data) => {
      equal(await source.accounts(), data.accounts, 'accounts')
    },
  ],
  [
    'list-order',
    async ({ source }, data) => {
      const page = await source.list()
      equal(ids(page), IN_ORDER, 'newest first, then by id')
      equal(page.next, null, 'next')
      for (const row of page.items) {
        const given = data.conversations.find((item) => item.row.id === row.id)
        equal(row, given?.row, `the row ${row.id}`)
      }
    },
  ],
  [
    'list-filters',
    async ({ source }) => {
      const expected: [ListOptions, string[]][] = [
        [{ lane: 'people' }, ['offer', 'a-tie', 'b-tie', 'hello', 'later']],
        [{ lane: 'reading' }, ['digest']],
        [{ lane: 'records' }, ['receipt']],
        [{ lane: 'noise' }, ['advert']],
        [{ state: 'new' }, ['digest', 'hello']],
        [{ state: 'todo' }, ['offer']],
        [{ state: 'waiting' }, ['b-tie']],
        [{ state: 'snoozed' }, ['later']],
        [{ state: 'done' }, ['a-tie']],
        [{ account: 'home' }, ['advert', 'digest', 'hello', 'later']],
        [{ lane: 'people', state: 'new', account: 'home' }, ['hello']],
        [{ lane: 'records', state: 'new' }, []],
        [{ account: 'no-such-account' }, []],
      ]
      for (const [options, wanted] of expected) {
        equal(ids(await source.list(options)), wanted, show(options))
      }
    },
  ],
  [
    'paging',
    async ({ source }, data) => {
      const all = data.conversations.map((item) => item.row.id)
      const walk = async (options: ListOptions): Promise<string[][]> => {
        const pages: string[][] = []
        let cursor: string | null = null
        do {
          const page: ConversationPage = await source.list(
            cursor === null ? options : { ...options, cursor },
          )
          pages.push(ids(page))
          cursor = page.next
        } while (cursor !== null && pages.length <= TOTAL)
        return pages
      }
      const expected: [ListOptions, number[]][] = [
        [{}, [50, 50, 50, 50, 30]],
        [{ limit: 100 }, [100, 100, 30]],
        [{ limit: 115 }, [115, 115]],
        [{ limit: 1000 }, [200, 30]],
        [{ limit: 200, lane: 'people', state: 'new', account: 'work' }, [200, 30]],
      ]
      for (const [options, sizes] of expected) {
        const pages = await walk(options)
        equal(
          pages.map((page) => page.length),
          sizes,
          `page sizes of ${show(options)}`,
        )
        equal(pages.flat(), all, `all pages of ${show(options)}`)
      }
      for (const options of [{ limit: 0 }, { limit: -1 }, { limit: 1.5 }, { cursor: 'nonsense' }]) {
        await fails(() => source.list(options), 'invalid', show(options))
      }
    },
    longMailbox,
  ],
  [
    'counts',
    async ({ source }) => {
      const everything = {
        lanes: { people: 5, reading: 1, records: 1, noise: 1 },
        states: { new: 2, todo: 1, waiting: 1, snoozed: 1, done: 1 },
        unread: { people: 2, reading: 1, records: 0, noise: 1 },
      }
      const home = {
        lanes: { people: 2, reading: 1, records: 0, noise: 1 },
        states: { new: 2, todo: 0, waiting: 0, snoozed: 1, done: 0 },
        unread: { people: 1, reading: 1, records: 0, noise: 1 },
      }
      const others: ListOptions[] = [
        {},
        { lane: 'reading' },
        { state: 'done' },
        { query: 'marzipan' },
        { limit: 1 },
      ]
      for (const options of others) {
        equal((await source.list(options)).counts, everything, `counts of ${show(options)}`)
        const inHome = { ...options, account: 'home' }
        equal((await source.list(inHome)).counts, home, `counts of ${show(inHome)}`)
      }
    },
  ],
  [
    // Whole words only: a source over a full-text index need not match inside one.
    'query',
    async ({ source }) => {
      const expected: [string, string[]][] = [
        ['HARBOUR offer', ['offer']],
        ['Revised', ['offer']],
        ['MARZIPAN', ['offer']],
        ['quill', ['hello']],
        ['noor@example.net', ['hello']],
        ['zeppelin', []],
        ['', IN_ORDER],
        ['  ', IN_ORDER],
      ]
      for (const [query, wanted] of expected) {
        equal(ids(await source.list({ query })), wanted, `query ${show(query)}`)
      }
      equal(ids(await source.list({ query: 'marzipan', lane: 'reading' })), [], 'query and lane')
    },
  ],
  [
    'conversation',
    async ({ source }, data) => {
      for (const given of data.conversations) {
        equal(await source.conversation(given.row.id), given, given.row.id)
      }
      const read = await source.conversation('offer')
      read.row.subject = 'changed by the reader'
      read.messages.length = 0
      equal(
        await source.conversation('offer'),
        fullConversation(),
        'after a reader changed its copy',
      )
    },
  ],
  [
    'not-found',
    async ({ source }) => {
      for (const id of ['no-such-conversation', '', 'OFFER']) {
        await fails(() => source.conversation(id), 'not-found', `conversation ${show(id)}`)
      }
    },
  ],
  [
    // What a write reports belongs to the cases of the writes.
    'watch',
    async ({ source, advance }) => {
      let calls = 0
      const count = (): void => {
        calls += 1
      }
      const stopFirst = source.watch(count)
      const stopSecond = source.watch(count)
      await source.list()
      await source.conversation('offer')
      await advance(60_000)
      await source.list()
      equal(calls, 0, 'reports of reads and of a minute in which nothing is due')
      stopFirst()
      stopFirst()
      stopSecond()
    },
  ],
]

/** The 9 reading cases every MailSource passes; `make` gives a fresh source holding `data` per case. */
export function mailSourceConformance(
  make: (data: MailData) => ConformanceHarness | Promise<ConformanceHarness>,
): ConformanceCase[] {
  return CASES.map(([name, body, data = mailbox]) => ({
    name,
    run: async () => body(await make(data()), data()),
  }))
}
