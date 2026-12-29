// First: the window stands before anything below is imported.
import { restoreDom } from '../setup/dom.ts'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'

import { LANES, createMemorySource } from '../../src/core/index.ts'
import type { Lane, MailData, MailSource } from '../../src/core/index.ts'
import { MAILBOXES, MailPage } from '../../src/react/index.ts'
import type { MailLocation, MailPageProps } from '../../src/react/index.ts'
import { seedMail } from '../../src/seed/index.ts'

afterAll(async () => {
  // Tiptap destroys an unmounted editor one tick later, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  restoreDom()
})

let mounted: { root: Root; node: HTMLElement } | undefined
let toasts: string[] = []
let unhook = (): void => {}

beforeEach(() => {
  toasts = []
  unhook = notify.onShow('success', ({ message }) => void toasts.push(String(message)))
})

afterEach(() => {
  unhook()
  act(() => mounted?.root.unmount())
  mounted?.node.remove()
  mounted = undefined
  document.body.innerHTML = ''
})

const pause = (ms: number): Promise<void> => act(() => new Promise((done) => setTimeout(done, ms)))

async function until<T>(read: () => T | null | undefined | false): Promise<T> {
  for (let i = 0; i < 300; i += 1) {
    const found = read()
    if (found) return found
    await pause(10)
  }
  throw new Error(`never came: ${document.body.textContent}`)
}

const all = (selector: string): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(selector),
]
const textOf = (node: Element): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()
const listed = (): string[] => all('[data-mail-open]').map((row) => row.dataset['mailOpen'] ?? '')
const tab = (label: string): HTMLElement | undefined =>
  all('[role="tab"]').find((entry) => textOf(entry).startsWith(label))
const inMail = (label: string): HTMLElement | undefined =>
  all('[data-slot="conversation-view"] button').find((button) => textOf(button) === label)
const onRow = (id: string, label: string): HTMLElement | null | undefined =>
  document
    .querySelector(`[data-mail-open="${id}"]`)
    ?.closest('[data-slot="mail-row"]')
    ?.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
const click = async (read: () => HTMLElement | null | undefined): Promise<void> => {
  const node = await until(read)
  await act(async () => node.click())
}

const seeded = (): MailData => seedMail({ now: new Date() })

/** The page under a host that keeps the place it is told, as a router does. */
function open({
  start = { tab: 'inbox' },
  data = seeded(),
  over = () => ({}),
  navigation,
}: {
  start?: MailLocation
  data?: MailData
  over?: (memory: MailSource) => Partial<MailSource>
  navigation?: MailPageProps['navigation']
} = {}) {
  const memory = createMemorySource({ data })
  const source: MailSource = { ...memory, ...over(memory) }
  const places: MailLocation[] = []
  function Host(): ReactElement {
    const [location, setLocation] = useState(start)
    return (
      <>
        <MailPage
          source={source}
          navigation={navigation}
          location={location}
          onLocationChange={(next) => {
            places.push(next)
            setLocation(next)
          }}
        />
        <ToastHost />
      </>
    )
  }
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  mounted = { root, node }
  act(() => root.render(<Host />))
  return { memory, places }
}

describe('Updates', () => {
  test('lists the lane records, and Archive takes a row out', async () => {
    const { memory } = open({ start: { tab: 'updates' } })
    const { items } = await memory.list({ lane: 'records' })
    const [first] = items
    await until(() => listed().length > 0)
    expect(listed()).toEqual(items.slice(0, listed().length).map((row) => row.id))
    expect(onRow(first!.id, 'Done')).toBeNull()
    expect(onRow(first!.id, 'Snooze')).toBeNull()
    await click(() => onRow(first!.id, 'Archive'))
    await until(() => !listed().includes(first!.id))
    await until(() => toasts.includes('Archived'))
    expect((await memory.conversation(first!.id)).row.folder).toBe('archive')
  })

  test('its open mail can be answered and archived', async () => {
    const data = seeded()
    const id = data.conversations.find(({ row }) => row.lane === 'records')!.row.id
    open({ data, start: { tab: 'updates', conversation: id } })
    await until(() => inMail('Reply'))
    expect(inMail('Archive')).toBeDefined()
  })

  test('a search from it can snooze the mail from people it finds', async () => {
    open({ start: { tab: 'updates', query: 'is:unread' } })
    await until(() => listed().length > 0)
    await until(() => document.querySelector('button[aria-label="Snooze"]'))
  })

  test('says so when it is empty', async () => {
    open({ data: { ...seeded(), conversations: [] }, start: { tab: 'updates' } })
    await until(() => textOf(document.body).includes('No updates.'))
  })
})

describe('Everything', () => {
  /** One mail of each lane, so every row is drawn. */
  const oneOfEach = (): MailData => {
    const data = seeded()
    const first = (lane: Lane) =>
      data.conversations.find(({ row }) => row.lane === lane && row.state !== 'done')!
    return { ...data, conversations: LANES.map(first) }
  }

  test('lists all four lanes, and a settled mail stays, open too', async () => {
    const data = oneOfEach()
    const id = data.conversations[0]!.row.id
    const { memory, places } = open({ data, start: { tab: 'all', conversation: id } })
    await until(() => listed().length === LANES.length)
    await click(() => inMail('Done'))
    await until(() => toasts.includes('Done'))
    await pause(50)
    expect((await memory.conversation(id)).row.state).toBe('done')
    expect(listed().toSorted()).toEqual(data.conversations.map(({ row }) => row.id).toSorted())
    expect(places).toEqual([])
  })

  test('says so when it is empty', async () => {
    open({ data: { ...seeded(), conversations: [] }, start: { tab: 'all' } })
    await until(() => textOf(document.body).includes('No mail.'))
  })
})

describe('navigation', () => {
  test('host draws no tab strip and names the open box', async () => {
    open({ start: { tab: 'updates' }, navigation: 'host' })
    await until(() => listed().length > 0)
    expect(all('[role="tab"]')).toEqual([])
    expect(all('h1').map(textOf)).toEqual(['Updates'])
  })

  test('the tabs are the boxes of MAILBOXES', async () => {
    open()
    await until(() => tab('Inbox'))
    for (const [index, node] of all('[role="tab"]').entries()) {
      expect(textOf(node)).toStartWith(MAILBOXES[index]!.label)
    }
    expect(all('[role="tab"]')).toHaveLength(MAILBOXES.length)
  })
})

describe('the account filter', () => {
  const filterBox = () =>
    document.querySelector<HTMLElement>('[role="combobox"][aria-label="Account"]')

  test('reaches the list, the counts and the search, and stays from box to box', async () => {
    const { memory, places } = open()
    const mine = await memory.list({ account: 'home', limit: 200 })
    const every = await memory.list()
    await click(filterBox)
    await click(() => all('[role="option"]').find((node) => textOf(node) === 'robin@example.net'))
    expect(places.at(-1)).toEqual({ tab: 'inbox', account: 'home' })
    const { states } = mine.counts
    expect(states.waiting).not.toBe(every.counts.states.waiting)
    await until(() => textOf(tab('Waiting')!) === `Waiting${states.waiting}`)
    expect(textOf(tab('Inbox')!)).toBe(`Inbox${states.new + states.todo}`)
    const ids = new Set(mine.items.map((row) => row.id))
    await until(() => listed().length > 0 && listed().every((id) => ids.has(id)))
    await click(() => tab('Everything'))
    expect(places.at(-1)).toMatchObject({ tab: 'all', account: 'home' })
  })

  test('narrows a search', async () => {
    const { memory } = open({ start: { tab: 'inbox', account: 'home', query: 'is:unread' } })
    const { items } = await memory.list({ account: 'home', query: 'is:unread' })
    await until(() => listed().length > 0)
    expect(listed()).toEqual(items.slice(0, listed().length).map((row) => row.id))
  })

  test('an account the source does not list reads as all accounts', async () => {
    const { memory } = open({ start: { tab: 'inbox', account: 'gone' } })
    const { items } = await memory.list({ state: 'new' })
    await until(() => listed()[0] === items[0]!.id)
  })

  test('is not drawn for one account', async () => {
    const data = seeded()
    open({ data: { ...data, accounts: data.accounts.slice(0, 1) } })
    await until(() => listed().length > 0)
    expect(filterBox()).toBeNull()
  })

  test('narrows Drafts, and a new mail starts from its account', async () => {
    const data = seeded()
    const [draft] = data.drafts!
    open({
      data: { ...data, drafts: [{ ...draft!, accountId: 'home' }, ...data.drafts!.slice(1)] },
      start: { tab: 'drafts', account: 'home' },
    })
    await until(() => listed().length > 0)
    expect(listed()).toEqual([draft!.id])
    expect(textOf(tab('Drafts')!)).toBe('Drafts1')
    await click(() => all('button').find((button) => textOf(button) === 'Write'))
    const from = await until(() =>
      document.querySelector<HTMLSelectElement>('select[aria-label="From account"]'),
    )
    expect(from.value).toBe('home')
  })

  test('a mail that left another account leaves no line on Sent once the full list holds it', async () => {
    let shift = 0
    let held = false
    let tell = (): void => {}
    const memory = createMemorySource({ data: seeded(), now: () => Date.now() + shift })
    const draft = await memory.draft.save({
      accountId: 'work',
      conversationId: null,
      mode: 'new',
      to: [{ name: 'Vera', address: 'vera@example.com' }],
      cc: [],
      bcc: [],
      subject: 'The ladders',
      text: 'Can you bring one?',
      html: null,
      attachments: [],
    })
    await memory.send(draft.id, draft.version, 'sent-elsewhere')
    // Past the ten seconds it waits.
    shift = 60_000
    open({
      start: { tab: 'sent', account: 'home' },
      over: () => ({
        ...memory,
        list: async (options) => {
          const page = await memory.list(options)
          return held
            ? page
            : { ...page, items: page.items.filter((row) => row.subject !== 'The ladders') }
        },
        watch: (onChange) => {
          tell = () => onChange({ ids: null })
          return memory.watch(onChange)
        },
      }),
    })
    await until(() => document.querySelector('[data-slot="mail-sending"]'))
    held = true
    await act(async () => tell())
    await until(() => document.querySelector('[data-slot="mail-sending"]') === null)
    expect(textOf(document.body)).not.toContain('The ladders')
  })
})
