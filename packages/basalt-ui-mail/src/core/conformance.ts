// The reading rules every MailSource keeps, as cases a source's test file registers: `test(c.name, c.run)`. It
// imports no test runner (the core may not import `bun:test`); `run` throws an Error on a failure.

import {
  cases,
  check,
  conversation,
  equal,
  fails,
  fullConversation,
  ids,
  IN_ORDER,
  mailbox,
  message,
  OWNER,
  show,
} from './conformance-kit.js'
import type { Body, ConformanceCase, ConformanceHarness } from './conformance-kit.js'
import type { ConversationPage, ListOptions } from './source.js'
import type { Conversation, MailData } from './types.js'

export type { ConformanceCase, ConformanceHarness } from './conformance-kit.js'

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

/** A mailbox with the owner's mail in three conversations, one of them in the trash. */
function sentMailbox(): MailData {
  const box = mailbox()
  const mine = (
    id: string,
    sentAt: string,
    at: string,
    folder: 'inbox' | 'trash',
  ): Conversation => {
    const found = conversation(id, at, { folder })
    const out = message(`${id}-out`, found.row, {
      from: OWNER,
      to: [{ name: 'Ada Poe', address: 'ada@example.org' }],
      cc: [{ name: null, address: 'desk@example.org' }],
      at: sentAt,
      outgoing: true,
    })
    return { ...found, messages: [out, ...found.messages] }
  }
  box.conversations.push(
    // The answer came long after the owner wrote: the sent list goes by the owner's mail.
    mine('asked', '2026-03-01T06:00:00.000Z', '2026-03-07T08:00:00.000Z', 'inbox'),
    mine('binned', '2026-03-05T06:00:00.000Z', '2026-03-05T07:00:00.000Z', 'trash'),
  )
  return box
}

const CASES: [name: string, body: Body, data?: () => MailData][] = [
  [
    'list-sent',
    async ({ source }) => {
      const page = await source.list({ sent: true })
      equal(ids(page), ['binned', 'offer', 'asked'], 'by when the owner last wrote')
      equal(
        page.items.map((row) => row.sent?.at),
        ['2026-03-05T06:00:00.000Z', '2026-03-04T09:00:00.000Z', '2026-03-01T06:00:00.000Z'],
        'sent.at',
      )
      equal(
        page.items[0]?.sent?.to.map((entry) => entry.address),
        ['ada@example.org', 'desk@example.org'],
        'sent.to',
      )
      const first = await source.list({ sent: true, limit: 2 })
      check(first.next !== null, 'a second page')
      const second = await source.list({ sent: true, limit: 2, cursor: first.next })
      equal([ids(first), ids(second), second.next], [['binned', 'offer'], ['asked'], null], 'paged')
      equal(page.counts, (await source.list()).counts, 'counts')
      equal(
        (await source.list()).items.filter((row) => row.sent !== undefined),
        [],
        'no other listing fills sent',
      )
    },
    sentMailbox,
  ],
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
        [{ state: 'new' }, ['hello']],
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
        states: { new: 1, todo: 1, waiting: 1, snoozed: 1, done: 1 },
        unread: { people: 2, reading: 1, records: 0, noise: 1 },
      }
      const home = {
        lanes: { people: 2, reading: 1, records: 0, noise: 1 },
        states: { new: 1, todo: 0, waiting: 0, snoozed: 1, done: 0 },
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

/** The reading cases every MailSource passes; `make` gives a fresh source holding `data` per case. */
export function mailSourceConformance(
  make: (data: MailData) => ConformanceHarness | Promise<ConformanceHarness>,
): ConformanceCase[] {
  return cases(CASES, make)
}
