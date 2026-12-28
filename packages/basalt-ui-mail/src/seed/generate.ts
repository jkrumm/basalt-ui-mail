import type {
  Attachment,
  Conversation,
  ConversationRow,
  Insight,
  Lane,
  Link,
  MailAccount,
  MailData,
  Message,
  SavedDraft,
  Sender,
  State,
} from '../core/index.js'
import {
  blockedImagesMail,
  colorlessMail,
  darkMail,
  dataImageMail,
  newsletter,
  plain,
  replyTo,
} from './bodies.js'
import { snippetOf } from '../core/snippet.js'
import type { Body } from './bodies.js'
import {
  ACCOUNTS,
  BILLERS,
  COLLEAGUES,
  LISTS,
  NEWCOMERS,
  NUISANCES,
  owner,
  SENTENCES,
  SUBJECTS,
} from './people.js'
import type { ListSource, Person } from './people.js'

export interface SeedOptions {
  /** Another seed gives other generated mail. */
  seed?: number
  /** The present of the mailbox: every time in it is set against this. */
  now: Date
  /** How many conversations. The hand-made awkward ones come first, so fewer than 19 leaves some out. */
  conversations?: number
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** mulberry32: small, seeded, and the same in every runtime. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Dice {
  chance: (p: number) => boolean
  below: (n: number) => number
  pick: <T>(items: readonly T[]) => T
}

function dice(seed: number): Dice {
  const next = random(seed)
  const below = (n: number): number => Math.floor(next() * n)
  return {
    chance: (p) => next() < p,
    below,
    pick: <T>(items: readonly T[]): T => items[below(items.length)] as T,
  }
}

/**
 * A download that needs no server: a one-page PDF naming the file, padded to `size` bytes, as a `data:` URL. Only
 * PDFs are attached without a `cid`.
 */
function fileHref({ name, type, size }: Pick<Attachment, 'name' | 'type' | 'size'>): string {
  const text = `BT /F1 18 Tf 72 770 Td (Invented file: ${name}) Tj ET`
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    `<</Length ${text.length}>>stream\n${text}\nendstream`,
  ]
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const at = String(body.length).padStart(10, '0')
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${at} 00000 n \n`
  })
  const table = `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<</Size 6/Root 1 0 R>>\n`
  // A fixed width, so that the padding changes no other length.
  const end = (at: number): string => `startxref\n${String(at).padStart(10, '0')}\n%%EOF\n`
  const padding = `%${'.'.repeat(Math.max(0, size - body.length - table.length - end(0).length - 2))}\n`
  const file = body + padding + table + end(body.length + padding.length)
  return `data:${type},${encodeURIComponent(file)}`
}

interface MessageSpec {
  body: Body
  outgoing?: boolean
  quoted?: [number, number][]
  attachments?: Omit<Attachment, 'id' | 'href'>[]
  cc?: Person[]
}

interface Spec {
  from: Person
  subject: string
  lane: Lane
  /** How long before `now` the latest message arrived. */
  age: number
  accountId?: string
  state?: State
  /** Snoozed until `now` plus this; negative is just past. */
  wakesIn?: number
  unread?: boolean
  starred?: boolean
  setBy?: ConversationRow['setBy']
  insight?: Insight | null
  /** Oldest first. */
  messages: MessageSpec[]
  links?: Link[]
  list?: ListSource
}

function iso(at: number): string {
  return new Date(at).toISOString()
}

function day(at: number): string {
  return iso(at).slice(0, 10)
}

function build(spec: Spec, id: string, now: number): Conversation {
  const accountId = spec.accountId ?? 'work'
  const latest = now - spec.age
  const them = { name: spec.from.name, address: spec.from.address }
  const messages = spec.messages.map((item, index): Message => {
    const outgoing = item.outgoing ?? false
    const messageId = `${id}-m${index + 1}`
    return {
      id: messageId,
      from: outgoing ? owner(accountId) : { ...them },
      to: [outgoing ? { ...them } : owner(accountId)],
      cc: (item.cc ?? []).map(({ name, address }) => ({ name, address })),
      at: iso(latest - (spec.messages.length - 1 - index) * 5 * HOUR),
      text: item.body.text,
      html: item.body.html,
      blockedImages: item.body.blockedImages,
      outgoing,
      quoted: item.quoted ?? [],
      attachments: (item.attachments ?? []).map((file, n): Attachment => {
        const fileId = `${messageId}-a${n + 1}`
        // An inline part has nothing to download.
        const href = file.cid === undefined ? fileHref(file) : null
        return { ...file, id: fileId, href }
      }),
    }
  })
  const last = messages.at(-1)
  const state = spec.lane === 'people' ? (spec.state ?? 'done') : null
  const row: ConversationRow = {
    id,
    accountId,
    subject: spec.subject,
    snippet: last === undefined ? '' : snippetOf(last, 140),
    from: them,
    count: messages.length,
    unread: spec.unread ?? false,
    starred: spec.starred ?? false,
    hasAttachments: messages.some((message) => message.attachments.length > 0),
    at: iso(latest),
    lane: spec.lane,
    // Done archives.
    folder: state === 'done' ? 'archive' : 'inbox',
    state,
    setBy: spec.setBy ?? 'rule',
    insight: spec.insight ?? null,
  }
  if (state === 'snoozed') row.snoozeUntil = iso(now + (spec.wakesIn ?? 3 * DAY))
  return { row, messages, links: spec.links ?? [], draftId: null }
}

function thread(): MessageSpec[] {
  const lines = [
    'Shall we plan the orchard day for the second weekend?',
    'The second weekend works. Who brings the ladders?',
    'I can bring two ladders. We still need gloves.',
    'Gloves are sorted, a dozen pairs from the shed.',
    'Lovely. I will write to the neighbours about parking.',
    'They say the lane is fine until five.',
    'Then we start at ten and stop at four.',
    'Agreed. See you under the pear tree.',
  ]
  let earlier = ''
  return lines.map((line, index): MessageSpec => {
    const outgoing = index % 2 === 0
    if (index === 0) {
      earlier = line
      return { body: plain(line), outgoing }
    }
    const { text, quoted } = replyTo(line, earlier)
    earlier = text
    return { body: plain(text), outgoing, quoted }
  })
}

/** One of each awkward shape, lane and state, all newer than any generated conversation. */
function shaped(now: number): Spec[] {
  const [kim, noor, ansel, mira, jonah, tamsin, desk] = COLLEAGUES as Person[]
  const [tidings, soil, deals] = LISTS as ListSource[]
  const [power, rail, books] = BILLERS as Person[]
  const [prizes, updates] = NUISANCES as Person[]
  const age = (n: number): number => (n + 1) * 40 * MINUTE

  const specs: Omit<Spec, 'age'>[] = [
    {
      // The first listed To do conversation, from a first-time sender.
      from: NEWCOMERS.enquiry,
      subject: 'A commission for the reading room',
      lane: 'people',
      state: 'todo',
      unread: true,
      setBy: 'model',
      insight: {
        ask: 'Say whether you can take the commission',
        summary: 'Wren asks for three oak benches for a reading room',
        due: day(now + 5 * DAY),
        facts: [
          { label: 'Benches', value: '3' },
          { label: 'Budget', value: '2,400 EUR' },
          {
            label: 'Unavailable January dates',
            value:
              '4 to 8, 14 to 16 and 23 January, while the floor of the reading room is sanded and the shelving is out',
          },
        ],
      },
      messages: [
        {
          body: plain(
            'Hello Robin,\n\nwould you build three oak benches for our reading room? We can spend 2,400 EUR.\n\nWren',
          ),
        },
      ],
    },
    {
      from: kim as Person,
      subject: 'Orchard day',
      lane: 'people',
      state: 'waiting',
      starred: true,
      setBy: 'owner',
      insight: {
        ask: null,
        summary: 'The orchard day is set from ten to four',
        due: null,
        facts: [],
      },
      messages: thread(),
    },
    {
      from: noor as Person,
      subject: 'Plans, contract and the two quotes',
      lane: 'people',
      state: 'todo',
      setBy: 'model',
      links: [
        {
          kind: 'task',
          ref: 'task-311',
          href: 'https://example.com/tasks/311',
          title: 'Compare the two quotes',
        },
        {
          kind: 'task',
          ref: 'task-312',
          href: 'https://example.com/tasks/312',
          title: 'Sign the contract',
        },
        {
          kind: 'document',
          ref: 'document-58',
          href: 'https://example.com/documents/58',
          title: 'Workshop contract',
        },
        {
          kind: 'topic',
          ref: 'topic-7',
          href: 'https://example.com/topics/7',
          title: 'Studio roof',
        },
      ],
      messages: [
        {
          body: plain(
            'Both quotes are attached under the same name, sorry. The older one is first.',
          ),
          cc: [desk as Person],
          attachments: [
            { name: 'quote.pdf', type: 'application/pdf', size: 84_213 },
            { name: 'quote.pdf', type: 'application/pdf', size: 91_877 },
          ],
        },
      ],
    },
    {
      from: ansel as Person,
      subject: '',
      lane: 'people',
      state: 'new',
      unread: true,
      messages: [{ body: plain('Sent this from the train and forgot the subject.') }],
    },
    {
      from: mira as Person,
      accountId: 'home',
      subject: 'Everything about the allotment rota, '.repeat(15).slice(0, 500),
      lane: 'people',
      state: 'snoozed',
      wakesIn: 4 * DAY,
      setBy: 'owner',
      messages: [{ body: plain('The subject says it all, at some length.') }],
    },
    {
      from: jonah as Person,
      accountId: 'home',
      subject: 'The van on Monday',
      lane: 'people',
      state: 'snoozed',
      wakesIn: -5 * MINUTE,
      setBy: 'owner',
      messages: [{ body: plain('Is the van still yours on Monday? I will ask again later.') }],
    },
    {
      from: tamsin as Person,
      subject: 'שלום — תוכנית הגינה / مخطط الحديقة',
      lane: 'people',
      state: 'new',
      unread: true,
      messages: [
        { body: plain('שלום רובין, התוכנית מוכנה.\n\nمرحبا، المخطط جاهز وسنلتقي يوم الخميس.') },
      ],
    },
    {
      from: desk as Person,
      accountId: 'club',
      subject: 'Bake sale 🥐🍰 — who is in? 🙋‍♀️',
      lane: 'people',
      state: 'done',
      messages: [{ body: plain('Saturday ☀️ We have flour 🌾, we need hands 👐.') }],
    },
    {
      from: NEWCOMERS.invite,
      accountId: 'club',
      subject: 'Would you judge the lantern contest?',
      lane: 'people',
      state: 'new',
      unread: true,
      setBy: 'model',
      insight: { ask: null, summary: 'An invitation to judge a contest', due: null, facts: [] },
      messages: [{ body: plain('We are short of one judge this year. Would you like to?') }],
    },
    {
      from: mira as Person,
      subject: 'Friday: what to bring',
      lane: 'people',
      state: 'done',
      messages: [{ body: colorlessMail() }],
    },
    {
      from: kim as Person,
      subject: 'The seed packet stamp',
      lane: 'people',
      state: 'done',
      messages: [
        {
          body: dataImageMail(),
          attachments: [
            { name: 'stamp.gif', type: 'image/gif', size: 43, cid: 'stamp@example.org' },
          ],
        },
      ],
    },
    {
      from: (tidings as ListSource).sender,
      list: tidings as ListSource,
      accountId: 'home',
      subject: SUBJECTS.reading[0] ?? '',
      lane: 'reading',
      unread: true,
      messages: [{ body: newsletter() }],
    },
    {
      from: (soil as ListSource).sender,
      list: soil as ListSource,
      accountId: 'home',
      subject: 'Night walk on Saturday',
      lane: 'reading',
      setBy: 'provider',
      messages: [{ body: darkMail() }],
    },
    {
      from: (deals as ListSource).sender,
      list: deals as ListSource,
      accountId: 'home',
      subject: 'The new lantern collection',
      lane: 'noise',
      unread: true,
      setBy: 'provider',
      messages: [{ body: blockedImagesMail() }],
    },
    {
      from: power as Person,
      subject: 'Your invoice for the workshop',
      lane: 'records',
      setBy: 'model',
      insight: {
        ask: null,
        summary: 'Cobalt Power billed 64.20 EUR',
        due: day(now + 12 * DAY),
        facts: [{ label: 'Amount', value: '64.20 EUR' }],
      },
      messages: [
        {
          body: plain('Your invoice is attached. The amount is collected in two weeks.'),
          attachments: [{ name: 'invoice.pdf', type: 'application/pdf', size: 40_960 }],
        },
      ],
    },
    {
      from: rail as Person,
      accountId: 'home',
      subject: 'Booking confirmation',
      lane: 'records',
      messages: [{ body: plain('Seat 24, carriage 3. Have a good journey.') }],
    },
    {
      from: books as Person,
      accountId: 'home',
      subject: 'Receipt for your order',
      lane: 'records',
      messages: [{ body: plain('Two books, 31.00 EUR, paid.') }],
    },
    {
      from: prizes as Person,
      subject: 'You have been selected',
      lane: 'noise',
      messages: [{ body: plain('Claim your hamper today.') }],
    },
    {
      from: updates as Person,
      subject: 'We updated our terms',
      lane: 'noise',
      messages: [{ body: plain('Nothing changes for you, mostly.') }],
    },
  ]
  return specs.map((spec, index) => ({ ...spec, age: age(index) }))
}

/** The state of a generated conversation in the lane people. */
function peopleState(roll: number): State {
  if (roll < 60) return 'done'
  if (roll < 72) return 'new'
  if (roll < 84) return 'todo'
  if (roll < 94) return 'waiting'
  return 'snoozed'
}

/** An ordinary conversation, the `index`th back in time. */
function ordinary(index: number, now: number, roll: Dice): Spec {
  // Behind every shaped one: two days back, then about two and a half a day.
  const age = 2 * DAY + index * 9 * HOUR + roll.below(8 * HOUR)
  const share = roll.below(100)
  const lane: Lane =
    share < 45 ? 'people' : share < 65 ? 'reading' : share < 85 ? 'records' : 'noise'
  const accountId = roll.pick(ACCOUNTS).id
  const subject = roll.pick(SUBJECTS[lane])
  const sentences = (): string =>
    Array.from({ length: 1 + roll.below(3) }, () => roll.pick(SENTENCES)).join(' ')
  const base = { age, lane, accountId, subject, starred: roll.chance(0.06) }

  if (lane === 'people') {
    const state = peopleState(roll.below(100))
    const messages: MessageSpec[] = [{ body: plain(sentences()) }]
    // A thread alternates; a waiting one ends with the owner's mail.
    const replies = state === 'waiting' ? 1 : roll.below(4) === 0 ? 2 : 0
    for (let n = 1; n <= replies; n += 1) {
      const earlier = messages[n - 1]?.body.text ?? ''
      const { text, quoted } = replyTo(sentences(), earlier)
      messages.push({ body: plain(text), quoted, outgoing: n % 2 === 1 })
    }
    const insight: Insight | null = roll.chance(0.4)
      ? {
          ask: state === 'todo' ? 'Reply with a day that suits you' : null,
          summary: `About: ${subject}`,
          due: state === 'todo' ? day(now + (1 + roll.below(14)) * DAY) : null,
          facts: [],
        }
      : null
    return {
      ...base,
      from: roll.pick(COLLEAGUES),
      state,
      wakesIn: (1 + roll.below(20)) * DAY,
      unread: state === 'new',
      setBy: insight === null ? 'rule' : 'model',
      insight,
      messages,
    }
  }
  if (lane === 'records') {
    return { ...base, from: roll.pick(BILLERS), messages: [{ body: plain(sentences()) }] }
  }
  const followed = lane === 'reading'
  // Half of the noise comes through no list.
  if (!followed && roll.chance(0.5)) {
    return { ...base, from: roll.pick(NUISANCES), messages: [{ body: plain(sentences()) }] }
  }
  const list = roll.pick(LISTS.filter((item) => item.followed === followed))
  const unread = roll.chance(0.3)
  return {
    ...base,
    from: list.sender,
    list,
    unread,
    messages: [{ body: plain(sentences()) }],
  }
}

/** A sender per address that wrote to the owner. */
function sendersOf(
  conversations: readonly Conversation[],
  people: ReadonlyMap<string, Person>,
  since: string,
): Sender[] {
  const first = new Map<string, string>()
  for (const { messages } of conversations) {
    for (const { from, at, outgoing } of messages) {
      const seen = first.get(from.address)
      if (!outgoing && (seen === undefined || at < seen)) first.set(from.address, at)
    }
  }
  return Array.from(first, ([address, at]): Sender => {
    const route = people.get(address)?.route ?? null
    return {
      address,
      route,
      images: people.get(address)?.images ?? false,
      isNew: at >= since,
      undecided: route === null,
    }
  })
}

/** The unsent mails, the last changed first: a new one, one not addressed yet and a reply. */
function seedDrafts(now: number, conversations: readonly Conversation[]): SavedDraft[] {
  const [kim, noor] = COLLEAGUES as Person[]
  const account = (ACCOUNTS[0] as MailAccount).id
  const blank = { version: 1, cc: [], bcc: [], html: null, attachments: [] }
  const fresh = { ...blank, conversationId: null, mode: 'new' as const, accountId: account }
  const drafts: SavedDraft[] = [
    {
      ...fresh,
      id: 'draft-1',
      updatedAt: iso(now - 25 * MINUTE),
      to: [{ name: (noor as Person).name, address: (noor as Person).address }],
      subject: 'Ladders for the orchard day',
      text: 'Hi Noor,\n\ncould you bring the long ladder? The one in the shed has a loose rung.',
    },
    {
      ...fresh,
      id: 'draft-2',
      updatedAt: iso(now - 5 * 60 * MINUTE),
      to: [],
      subject: '',
      text: 'Things to ask the neighbours before the weekend: parking, water and the gate key.',
    },
  ]
  const thread = conversations.find(({ row }) => row.subject === 'Orchard day')
  if (thread !== undefined) {
    drafts.push({
      ...blank,
      id: 'draft-3',
      updatedAt: iso(now - 2 * DAY),
      accountId: thread.row.accountId,
      conversationId: thread.row.id,
      mode: 'reply',
      to: [{ name: (kim as Person).name, address: (kim as Person).address }],
      subject: 'Re: Orchard day',
      text: 'Ten works for me. I will bring the gloves and something to drink.',
    })
  }
  return drafts
}

/**
 * A whole invented mailbox. The same arguments give the same data. Every person, address and URL is made up and
 * under example.com, example.org or example.net; an attachment downloads from a `data:` URL of invented bytes.
 */
export function seedMail({ seed = 1, now, conversations = 600 }: SeedOptions): MailData {
  const present = now.getTime()
  const roll = dice(seed)
  const fixed = shaped(present).slice(0, conversations)
  const specs = fixed.concat(
    Array.from({ length: Math.max(0, conversations - fixed.length) }, (_, index) =>
      ordinary(index, present, roll),
    ),
  )
  const built = specs.map((spec, index) => build(spec, `conv-${index + 1}`, present))
  const since = iso(present - 30 * DAY)
  const people = new Map(specs.map(({ from }) => [from.address, from]))

  const lists = LISTS.map(({ id, name, followed }) => {
    const through = built.filter((_, index) => specs[index]?.list?.id === id)
    return {
      id,
      name,
      followed,
      count30d: through.flatMap((item) => item.messages).filter((mail) => mail.at >= since).length,
      conversationIds: through.map((item) => item.row.id),
    }
  })

  const drafts = seedDrafts(present, built)

  return {
    drafts,
    accounts: ACCOUNTS.map((account) => ({
      ...account,
      syncedAt: iso(present - (account.health === 'ok' ? 2 * MINUTE : 2 * DAY)),
    })),
    conversations: built,
    senders: sendersOf(built, people, since),
    lists,
  }
}
