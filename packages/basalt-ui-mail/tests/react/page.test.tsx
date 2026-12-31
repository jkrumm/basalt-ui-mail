import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import type { ReactElement } from 'react'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'

import { MailError, createMemorySource } from '../../src/core/index.ts'
import type { ConversationRow, Draft, MailSource, OutboxItem } from '../../src/core/index.ts'
import { MailPage } from '../../src/react/index.ts'
import type { MailLocation, MailPageProps } from '../../src/react/index.ts'
import { seedMail } from '../../src/seed/index.ts'
import { todoFirst } from '../setup/mail.ts'

// No global DOM for the suite: this file installs a happy-dom window for its own tests and restores the globals after.
const win = new Window({ url: 'http://localhost/' })
const names = [
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLFieldSetElement',
  'HTMLFormElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'Element',
  'Node',
  'Text',
  'DocumentFragment',
  'MouseEvent',
  'KeyboardEvent',
  'PointerEvent',
  'FocusEvent',
  'Event',
  'CustomEvent',
  'DOMParser',
  'MutationObserver',
  'ResizeObserver',
  'Range',
  'Selection',
  'ShadowRoot',
  'SVGElement',
] as const
const installed: Record<string, unknown> = {
  window: win,
  ...Object.fromEntries(names.map((name) => [name, win[name]])),
  getComputedStyle: win.getComputedStyle.bind(win),
  getSelection: win.getSelection.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  CSS: { escape: (text: string) => text },
  innerWidth: 1280,
  innerHeight: 800,
  IS_REACT_ACT_ENVIRONMENT: true,
}
const previous = new Map<string, PropertyDescriptor | undefined>()

beforeAll(() => {
  // happy-dom lays nothing out, and the virtual list draws no row into a height of 0.
  for (const size of ['offsetHeight', 'clientHeight'] as const) {
    Object.defineProperty(win.HTMLElement.prototype, size, {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset['slot'] === 'virtual-list' ? 640 : 0
      },
    })
  }
  for (const [key, value] of Object.entries(installed)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
})

afterAll(async () => {
  // Tiptap destroys an unmounted editor one tick later, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

let roots: { root: Root; node: HTMLElement }[] = []

function mount(element: ReactElement): HTMLElement {
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  act(() => root.render(element))
  roots.push({ root, node })
  return node
}

afterEach(() => {
  for (const unhook of unhooks) unhook()
  for (const { root, node } of roots) {
    act(() => root.unmount())
    node.remove()
  }
  roots = []
})

const pause = (ms: number): Promise<void> => act(() => new Promise((done) => setTimeout(done, ms)))

async function until<T>(read: () => T | null | undefined | false): Promise<T> {
  for (let i = 0; i < 500; i += 1) {
    const found = read()
    if (found) return found
    await pause(10)
  }
  throw new Error(`never came: ${document.body.textContent}`)
}

const textOf = (node: Element): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()

const buttonNamed = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => (button.getAttribute('aria-label') ?? textOf(button)) === label,
  )

const press = async (label: string): Promise<void> => {
  const button = await until(() => buttonNamed(label))
  await act(async () => button.click())
}

// The toast is basalt-ui's own and needs a DOM at import time, so what it was given is taken where its host receives it.
let toasts: {
  message: string
  title?: string | undefined
  key?: string | undefined
  undo?: (() => void | Promise<void>) | undefined
  action?: { label: string; run: () => void } | undefined
}[] = []
let unhooks: (() => void)[] = []

beforeEach(() => {
  toasts = []
  unhooks = (['success', 'error', 'info', 'warning'] as const).map((kind) =>
    notify.onShow(kind, ({ message, title, key, undo, action }) => {
      toasts.push({ message: String(message), title, key, undo: undo?.revert, action })
    }),
  )
})

const undo = async (message: string): Promise<void> => {
  const toast = await until(() => toasts.find((entry) => entry.message === message && entry.undo))
  await act(async () => void (await toast.undo?.()))
}

type Over = (memory: MailSource) => Partial<MailSource>

async function setup(over: Over = () => ({}), data = todoFirst()) {
  const memory = createMemorySource({ data })
  const source: MailSource = { ...memory, ...over(memory) }
  const [todo, reading] = await Promise.all([
    memory.list({ state: 'todo' }),
    memory.list({ lane: 'reading' }),
  ])
  return { memory, source, todo: todo.items, reading: reading.items, counts: todo.counts }
}

/** The page, with every place it asked its host to go to. */
function open(props: Omit<MailPageProps, 'onLocationChange'>) {
  const places: MailLocation[] = []
  mount(
    <>
      <MailPage {...props} onLocationChange={(next) => places.push(next)} />
      <ToastHost />
    </>,
  )
  return places
}

const MAIL = '[data-slot="conversation-view"]'

const listed = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-mail-open]')].map(
    (row) => row.dataset['mailOpen'] ?? '',
  )

const subject = (): string =>
  textOf(document.querySelector(`${MAIL} h2`) ?? document.createElement('p'))

const at = (rows: ConversationRow[], index: number): ConversationRow => {
  const row = rows[index]
  if (row === undefined) throw new Error(`the seed has no row ${index}`)
  return row
}

const opened = (row: ConversationRow) => until(() => subject() === row.subject)

/** The button of the open mail, not the one of its row. */
const pressInMail = async (label: string): Promise<void> => {
  const button = await until(() =>
    [...document.querySelectorAll<HTMLButtonElement>(`${MAIL} button`)].find(
      (entry) => textOf(entry) === label,
    ),
  )
  await act(async () => button.click())
}

const pressKey = async (key: string): Promise<void> => {
  const mail = await until(() => document.querySelector(MAIL))
  await act(async () => {
    mail.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}

/** The Done of the first row; a tab has that name too. */
const doneOnRow = async (): Promise<void> => {
  const button = await until(() =>
    document.querySelector<HTMLButtonElement>('button[aria-label="Done"]'),
  )
  await act(async () => button.click())
}

const tabs = (): string[] => [...document.querySelectorAll('[role="tab"]')].map(textOf)

const saveNew = (memory: MailSource, over: Partial<Draft> = {}) =>
  memory.draft.save({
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
    ...over,
  })

type EditorHandle = { commands: { insertContent: (text: string) => void } }

const openTab = async (label: string): Promise<void> => {
  const tab = await until(() =>
    [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((entry) =>
      textOf(entry).startsWith(label),
    ),
  )
  await act(async () => tab.click())
}

const openRow = async (id: string): Promise<void> => {
  const row = await until(() => document.querySelector<HTMLElement>(`[data-mail-open="${id}"]`))
  await act(async () => row.click())
}

const discardRow = async (id: string): Promise<void> => {
  const button = await until(() =>
    document
      .querySelector(`[data-mail-open="${id}"]`)
      ?.closest('[data-slot="mail-row"]')
      ?.querySelector<HTMLButtonElement>('button[aria-label="Discard"]'),
  )
  await act(async () => button.click())
}

const subjectField = () => document.querySelector<HTMLInputElement>('input[aria-label="Subject"]')

describe('the mail page', () => {
  test('the tabs count what waits, and Done has no count', async () => {
    const { source, counts } = await setup(undefined, seedMail({ now: new Date() }))
    open({ source })
    await until(() => listed().length > 0)
    const { states, unread } = counts
    expect(tabs()).toEqual([
      `Inbox${states.todo + states.new}`,
      'Updates',
      `Reading${unread.reading}`,
      `Waiting${states.waiting}`,
      `Snoozed${states.snoozed}`,
      'Drafts3',
      'Sent',
      'Done',
      'Everything',
    ])
  })

  test('Reading stops counting at 99', async () => {
    const { source } = await setup((memory) => ({
      list: async (options) => {
        const page = await memory.list(options)
        const unread = { ...page.counts.unread, reading: 100 }
        return { ...page, counts: { ...page.counts, unread } }
      },
    }))
    open({ source })
    // The capped count on screen, then the full one for a screen reader.
    await until(() => tabs().includes('Reading99+100'))
  })

  test('the inbox shows all of New before To do, over their pages', async () => {
    // Three of New, so the few rows drawn hold the first of To do as well.
    const { conversations, ...rest } = seedMail({ now: new Date() })
    const fresh = conversations.filter(({ row }) => row.state === 'new')
    const others = conversations.filter(({ row }) => row.state !== 'new')
    const { source, memory, todo } = await setup(
      (held) => ({ list: (options) => held.list({ ...options, limit: 2 }) }),
      { ...rest, conversations: [...fresh.slice(0, 3), ...others] },
    )
    const { items } = await memory.list({ state: 'new' })
    expect(items).toHaveLength(3)
    open({ source })
    const all = [...items, ...todo].map((row) => row.id)
    await until(() => listed().length >= Math.min(all.length, 7))
    expect(listed()).toEqual(all.slice(0, listed().length))
  })

  test('Done opens the next mail, and Undo restores the first', async () => {
    const { source, memory, todo } = await setup()
    const [first, second] = [at(todo, 0), at(todo, 1)]
    const places = open({ source, location: undefined })
    await until(() => listed().includes(first.id))
    await act(async () =>
      document.querySelector<HTMLElement>(`[data-mail-open="${first.id}"]`)?.click(),
    )
    await opened(first)
    await pressInMail('Done')
    await opened(second)
    expect(listed()).not.toContain(first.id)
    expect((await memory.conversation(first.id)).row.state).toBe('done')
    await undo('Done')
    await opened(first)
    await until(() => listed()[0] === first.id)
    expect((await memory.conversation(first.id)).row.state).toBe('todo')
    expect(places.map((place) => place.conversation)).toEqual([first.id, second.id, first.id])
  })

  test('Done on a row leaves the open mail alone', async () => {
    const { source, todo } = await setup()
    const [first, second] = [at(todo, 0), at(todo, 1)]
    const places = open({ source, location: { tab: 'inbox', conversation: second.id } })
    await until(() => listed().includes(first.id))
    await doneOnRow()
    await until(() => !listed().includes(first.id))
    expect(subject()).toBe(second.subject)
    expect(places).toEqual([])
  })

  test('a Done the source refuses brings the row back and says so', async () => {
    const { source, todo } = await setup(() => ({
      act: () => Promise.reject(new MailError('unavailable', 'down')),
    }))
    open({ source })
    await until(() => listed().length > 0)
    await doneOnRow()
    await until(() => toasts.some((toast) => toast.message === 'Not done'))
    await until(() => listed()[0] === at(todo, 0).id)
  })

  test('an open newsletter is archived by its button and by e, and Undo restores it', async () => {
    const { source, memory, reading } = await setup()
    const [first, second] = [at(reading, 0), at(reading, 1)]
    const folder = async () => (await memory.conversation(first.id)).row.folder
    open({ source, location: undefined })
    const reads = await until(() =>
      [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
        textOf(tab).startsWith('Reading'),
      ),
    )
    await act(async () => reads.click())
    await until(() => listed().includes(first.id))
    await act(async () =>
      document.querySelector<HTMLElement>(`[data-mail-open="${first.id}"]`)?.click(),
    )
    await opened(first)
    for (const archive of [() => pressInMail('Archive'), () => pressKey('e')]) {
      await archive()
      await opened(second)
      await until(() => !listed().includes(first.id))
      expect(await folder()).toBe('archive')
      await undo('Archived')
      await opened(first)
      await until(() => listed()[0] === first.id)
      expect(await folder()).toBe('inbox')
      toasts.length = 0
    }
  })

  test('Archive on a row in Reading archives, and there is no Snooze', async () => {
    const { source, memory, reading } = await setup()
    const first = at(reading, 0)
    open({ source, location: { tab: 'reading' } })
    await until(() => listed().includes(first.id))
    expect(buttonNamed('Snooze')).toBeUndefined()
    const archive = await until(() =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Archive"]'),
    )
    await act(async () => archive.click())
    await until(() => !listed().includes(first.id))
    expect((await memory.conversation(first.id)).row.folder).toBe('archive')
  })

  test('Task makes one task and links it, and a link that failed is tried again alone', async () => {
    let refuse = true
    const { source, memory, todo } = await setup((held) => ({
      link: (id, link) => {
        if (!refuse) return held.link(id, link)
        refuse = false
        return Promise.reject(new MailError('unavailable', 'down'))
      },
    }))
    const conversations = await Promise.all(todo.map((entry) => memory.conversation(entry.id)))
    const row = conversations.find(({ links }) => !links.some(({ kind }) => kind === 'task'))?.row
    if (row === undefined) throw new Error('the seed has no mail without a task')
    const made: string[] = []
    open({
      source,
      location: { tab: 'inbox', conversation: row.id },
      createTask: async ({ id, subject: title }) => {
        made.push(id)
        return { ref: 'T-1', href: 'https://example.com/T-1', title }
      },
    })
    await opened(row)
    // Beside Snooze as a button of its own, and the key runs the same action.
    const button = buttonNamed('Task')
    if (button === undefined) throw new Error('no Task button on the open mail')
    await act(async () => button.click())
    await until(() => toasts.some((toast) => toast.message.startsWith('Task made, not linked')))
    await pressKey('t')
    await until(() => toasts.some((toast) => toast.message === 'Task made'))
    expect(made).toEqual([row.id])
    const { links } = await memory.conversation(row.id)
    expect(links).toContainEqual({
      kind: 'task',
      ref: 'T-1',
      href: 'https://example.com/T-1',
      title: row.subject,
    })
    await until(() => document.querySelector('a[href="https://example.com/T-1"]'))
    expect(buttonNamed('Task')).toBeUndefined()
  })

  test('a change at the source shows without a reload', async () => {
    const { source, memory, todo } = await setup()
    const first = at(todo, 0)
    open({ source })
    await until(() => listed().includes(first.id))
    const before = tabs()[0]
    await act(async () => {
      await memory.act([first.id], { type: 'state', state: 'done' }, 'elsewhere')
    })
    await until(() => !listed().includes(first.id))
    expect(tabs()[0]).not.toBe(before)
  })

  test('opening an unread mail marks it read', async () => {
    const { source, memory, reading } = await setup()
    const row = reading.find((entry) => entry.unread)
    if (row === undefined) throw new Error('the seed has no unread mail to read')
    open({ source, location: { tab: 'reading', conversation: row.id } })
    await opened(row)
    for (let i = 0; i < 100 && (await memory.conversation(row.id)).row.unread; i += 1) {
      await pause(10)
    }
    expect((await memory.conversation(row.id)).row.unread).toBe(false)
  })

  test('a mail that arrives while its conversation is open stays unread', async () => {
    const { source, memory, todo } = await setup()
    const row = todo.find((entry) => !entry.unread)
    if (row === undefined) throw new Error('the seed has no read mail to do')
    const { messages } = await memory.conversation(row.id)
    const [message] = messages
    if (message === undefined) throw new Error('the mail has no message')
    open({ source, location: { tab: 'inbox', conversation: row.id } })
    await opened(row)
    await pause(50)
    const arrived = { ...message, id: 'arrived', outgoing: false, at: new Date().toISOString() }
    await act(async () =>
      memory.deliver(
        { ...arrived, conversationId: row.id, accountId: row.accountId, subject: row.subject },
        { lane: 'people', state: 'todo' },
      ),
    )
    await pause(100)
    expect((await memory.conversation(row.id)).row.unread).toBe(true)
  })

  test('Undo leaves a mail opened since Done where it is', async () => {
    const { source, memory, todo } = await setup()
    const [first, third] = [at(todo, 0), at(todo, 2)]
    const pick = (row: ConversationRow) =>
      act(async () => document.querySelector<HTMLElement>(`[data-mail-open="${row.id}"]`)?.click())
    const places = open({ source, location: undefined })
    await until(() => listed().includes(first.id))
    await pick(first)
    await opened(first)
    await pressInMail('Done')
    await opened(at(todo, 1))
    await pick(third)
    await undo('Done')
    expect((await memory.conversation(first.id)).row.state).toBe('todo')
    expect(places.at(-1)?.conversation).toBe(third.id)
  })

  test('Undo leaves a search changed since Done where it is', async () => {
    const { source, memory, todo } = await setup()
    const first = at(todo, 0)
    const places: MailLocation[] = []
    let search = (_query: string): void => {}
    function Host(): ReactElement {
      const [location, setLocation] = useState<MailLocation>({
        tab: 'inbox',
        conversation: first.id,
      })
      search = (query) => setLocation((old) => ({ ...old, query }))
      return (
        <MailPage
          source={source}
          location={location}
          onLocationChange={(next) => {
            places.push(next)
            setLocation(next)
          }}
        />
      )
    }
    mount(
      <>
        <Host />
        <ToastHost />
      </>,
    )
    await opened(first)
    await until(() => listed().includes(first.id))
    await pressInMail('Done')
    await opened(at(todo, 1))
    act(() => search('from:noor'))
    await undo('Done')
    expect((await memory.conversation(first.id)).row.state).toBe('todo')
    expect(places.map((place) => place.conversation)).toEqual([at(todo, 1).id])
  })

  test('Undo after a move to another tab restores the mail and leaves the owner there', async () => {
    const { source, memory, todo } = await setup()
    const first = at(todo, 0)
    const places = open({ source, location: undefined })
    await until(() => listed().includes(first.id))
    await act(async () =>
      document.querySelector<HTMLElement>(`[data-mail-open="${first.id}"]`)?.click(),
    )
    await opened(first)
    await pressInMail('Done')
    await until(() => toasts.some((toast) => toast.message === 'Done'))
    await openTab('Waiting')
    await undo('Done')
    expect((await memory.conversation(first.id)).row.state).toBe('todo')
    expect(places.at(-1)).toMatchObject({ tab: 'waiting' })
  })

  test('a mail that did not leave is one line, and opens its own draft', async () => {
    const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
    const draft = await memory.draft.save({
      accountId: at((await memory.list()).items, 0).accountId,
      conversationId: null,
      mode: 'new',
      to: [],
      cc: [],
      bcc: [],
      subject: 'The invoice',
      html: '<p>Here it is</p>',
      text: 'Here it is',
      attachments: [],
    })
    const item = {
      id: 'o1',
      draftId: draft.id,
      subject: draft.subject,
      to: [],
    } as unknown as OutboxItem
    const source: MailSource = {
      ...memory,
      outbox: async () => [
        { ...item, id: 'o2', draftId: 'gone', status: 'failed' },
        { ...item, status: 'failed' },
      ],
    }
    open({ source })
    await until(() => document.querySelector('[data-slot="mail-stuck"]'))
    const lines = [...document.querySelectorAll('[data-slot="mail-stuck"]')].map(textOf)
    expect(lines).toEqual(['Not sentThe invoiceOpen draft'])
    await press('Open draft')
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'Here it is')
  })

  test('Done on a row leaves a new mail being written alone', async () => {
    const { source, todo } = await setup()
    const first = at(todo, 0)
    const places = open({ source, location: { tab: 'inbox', conversation: first.id } })
    await opened(first)
    await press('Write')
    await until(() => document.body.textContent?.includes('New mail'))
    await doneOnRow()
    await until(() => !listed().includes(first.id))
    expect(document.body.textContent).toContain('New mail')
    expect(places).toEqual([])
  })

  test('a page that does not come says so, and the rows stay', async () => {
    const { source } = await setup((memory) => ({
      list: (options) =>
        options?.cursor === undefined
          ? memory.list({ ...options, limit: 2 })
          : Promise.reject(new MailError('invalid', 'no such cursor')),
    }))
    open({ source })
    await until(() => toasts.some((toast) => toast.message === 'Could not load more mail'))
    expect(listed()).toHaveLength(2)
  })

  test('a failed reply opened and discarded is not asked for again', async () => {
    const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
    const row = at((await memory.list({ state: 'todo' })).items, 0)
    const draft = await memory.draft.save({
      accountId: row.accountId,
      conversationId: row.id,
      mode: 'reply',
      to: [row.from],
      cc: [],
      bcc: [],
      subject: row.subject,
      html: '<p>Yes, gladly</p>',
      text: 'Yes, gladly',
      attachments: [],
    })
    const item = {
      id: 'o1',
      draftId: draft.id,
      subject: draft.subject,
      to: [],
    } as unknown as OutboxItem
    open({ source: { ...memory, outbox: async () => [{ ...item, status: 'failed' }] } })
    await press('Open draft')
    await opened(row)
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'Yes, gladly')
    await press('Discard draft')
    await until(() => document.querySelector('.ProseMirror')?.textContent === '')
    await press('Write')
    await until(() => textOf(document.body).includes('New mail'))
    await press('Discard draft')
    await opened(row)
    await until(() => document.querySelector(`${MAIL} .ProseMirror, ${MAIL} [role="alert"]`))
    await pause(50)
    expect(textOf(document.body)).not.toContain('could not be read')
  })

  test('a locked draft opened from the outbox line offers unlock and then opens', async () => {
    const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
    const row = at((await memory.list({ state: 'todo' })).items, 0)
    const draft = await memory.draft.save({
      accountId: row.accountId,
      conversationId: row.id,
      mode: 'reply',
      to: [row.from],
      cc: [],
      bcc: [],
      subject: row.subject,
      html: '<p>Yes, gladly</p>',
      text: 'Yes, gladly',
      attachments: [],
    })
    const item = {
      id: 'o1',
      draftId: draft.id,
      subject: draft.subject,
      to: [],
    } as unknown as OutboxItem
    let locked = true
    let asked = 0
    open({
      source: {
        ...memory,
        outbox: async () => [{ ...item, status: 'failed' }],
        draft: {
          ...memory.draft,
          get: async (id) => {
            if (locked) throw new MailError('session-required', 'unlock to read')
            return memory.draft.get(id)
          },
        },
      },
      unlock: async () => {
        asked += 1
        locked = false
        return true
      },
    })
    await press('Open draft')
    const toast = await until(() => toasts.find((entry) => entry.message === 'The draft is locked'))
    expect(toast.action?.label).toBe('Unlock')
    await act(async () => toast.action?.run())
    await opened(row)
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'Yes, gladly')
    expect(asked).toBe(1)
  })

  test('Write starts empty, and the mail left unsent is in Drafts, opened with what it holds', async () => {
    const { source, memory } = await setup()
    const draft = await saveNew(memory)
    open({ source })
    await press('Write')
    await until(() => textOf(document.body).includes('New mail'))
    const subjectBox = await until(subjectField)
    expect(subjectBox.value).toBe('')
    expect((await until(() => document.querySelector('.ProseMirror'))).textContent).toBe('')
    expect(textOf(document.querySelector('[data-slot="composer"]')!)).not.toContain('Vera')

    await openTab('Drafts')
    await until(() => listed()[0] === draft.id)
    // The account address arrives with its own read.
    const row = () => textOf(document.querySelector('[data-slot="mail-row"]')!)
    await until(() => row().includes('robin@example.com'))
    for (const part of ['Vera', 'The ladders', 'Can you bring one?']) {
      expect(row()).toContain(part)
    }
    await openRow(draft.id)
    await until(() => subjectField()?.value === 'The ladders')
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'Can you bring one?')
  })

  test('Write over a mail being written starts another, and keeps the first as a draft', async () => {
    const { source, memory } = await setup()
    const draft = await saveNew(memory)
    open({ source })
    await openTab('Drafts')
    await openRow(draft.id)
    await until(() => subjectField()?.value === 'The ladders')
    await press('Write')
    await until(() => subjectField()?.value === '')
    expect((await memory.draft.list()).map(({ id }) => id)).toContain(draft.id)
  })

  test('Discard on a draft row closes it, and Undo saves its content again', async () => {
    const { source, memory } = await setup()
    const draft = await saveNew(memory)
    open({ source })
    await openTab('Drafts')
    await openRow(draft.id)
    await until(() => subjectField()?.value === 'The ladders')
    await discardRow(draft.id)
    await until(() => !listed().includes(draft.id))
    expect(subjectField()).toBeNull()
    await undo('Draft discarded')
    await until(() => textOf(document.body).includes('Can you bring one?'))
    const [again] = await memory.draft.list()
    expect(again).toMatchObject({ subject: 'The ladders', text: draft.text, to: draft.to })
    expect(listed()).toContain(again!.id)
  })

  test('Discard right after typing leaves no second draft, and Undo keeps what was typed', async () => {
    const { source, memory } = await setup()
    const draft = await saveNew(memory)
    open({ source })
    await openTab('Drafts')
    await openRow(draft.id)
    const box = await until(() => document.querySelector('.ProseMirror'))
    const { commands } = (box as unknown as { editor: EditorHandle }).editor
    await act(async () => commands.insertContent(' Thanks.'))
    await discardRow(draft.id)
    // The composer is gone: a second copy would show by now.
    await pause(50)
    expect((await memory.draft.list()).filter((held) => held.subject === 'The ladders')).toEqual([])
    await undo('Draft discarded')
    const again = (await memory.draft.list()).filter((held) => held.subject === 'The ladders')
    expect(again).toHaveLength(1)
    expect(again[0]!.text).toContain('Thanks.')
  })

  test('a draft whose typed text cannot be saved is not discarded', async () => {
    let refuse = false
    const { source, memory } = await setup((held) => ({
      draft: {
        ...held.draft,
        save: async (draft) => {
          if (refuse) throw new MailError('conflict', 'changed elsewhere')
          return held.draft.save(draft)
        },
      },
    }))
    const draft = await saveNew(memory)
    open({ source })
    await openTab('Drafts')
    await openRow(draft.id)
    const box = await until(() => document.querySelector('.ProseMirror'))
    const { commands } = (box as unknown as { editor: EditorHandle }).editor
    refuse = true
    await act(async () => commands.insertContent(' Thanks.'))
    await discardRow(draft.id)
    await until(() => toasts.some((toast) => toast.message === 'Draft not discarded'))
    // The text that could not be saved is still in front of the owner.
    expect(document.querySelector('.ProseMirror')?.textContent).toContain('Thanks.')
    expect((await memory.draft.list()).map(({ id }) => id)).toContain(draft.id)
  })

  test('nothing typed while a discard is under way brings the draft back', async () => {
    let answer = (): void => {}
    const answered = new Promise<void>((done) => (answer = done))
    const { source, memory } = await setup((held) => ({
      draft: {
        ...held.draft,
        discard: async (id) => {
          await answered
          return held.draft.discard(id)
        },
      },
    }))
    const draft = await saveNew(memory)
    open({ source })
    await openTab('Drafts')
    await openRow(draft.id)
    const box = await until(() => document.querySelector('.ProseMirror'))
    const { commands } = (box as unknown as { editor: EditorHandle }).editor
    await discardRow(draft.id)
    expect(document.querySelector('[data-slot="composer"]')?.hasAttribute('inert')).toBe(true)
    await act(async () => commands.insertContent(' Thanks.'))
    await act(async () => answer())
    await until(() => subjectField() === null)
    await pause(50)
    expect((await memory.draft.list()).filter((held) => held.subject === 'The ladders')).toEqual([])
  })

  test('a reply draft opens in its conversation', async () => {
    const { source, memory, todo } = await setup()
    const row = at(todo, 0)
    const draft = await saveNew(memory, { conversationId: row.id, mode: 'reply' })
    open({ source })
    await openTab('Drafts')
    await openRow(draft.id)
    await opened(row)
    await until(
      () => document.querySelector(`${MAIL} .ProseMirror`)?.textContent === 'Can you bring one?',
    )
  })

  test('locked drafts offer Unlock, then list', async () => {
    let locked = true
    const { source } = await setup((memory) => ({
      draft: {
        ...memory.draft,
        list: async () => {
          if (locked) throw new MailError('session-required', 'unlock to read')
          return memory.draft.list()
        },
      },
    }))
    open({ source, unlock: async () => !(locked = false) })
    await openTab('Drafts')
    await until(() => textOf(document.body).includes('The drafts are locked'))
    expect(textOf(document.body)).not.toContain('No drafts.')
    await press('Unlock')
    await until(() => listed().length === 3)
  })

  test('drafts that could not be read are not shown as empty', async () => {
    const { source } = await setup((memory) => ({
      draft: {
        ...memory.draft,
        list: () => Promise.reject(new MailError('invalid', 'broken')),
      },
    }))
    open({ source })
    await openTab('Drafts')
    await until(() => textOf(document.body).includes('The drafts could not be read'))
    expect(textOf(document.body)).not.toContain('No drafts.')
  })

  test('a mail that is gone says so', async () => {
    const { source } = await setup()
    open({ source, location: { tab: 'inbox', conversation: 'nowhere' } })
    await until(() => document.body.textContent?.includes('This mail is no longer here.'))
  })

  test('an empty tab says what is empty', async () => {
    const source = createMemorySource({
      data: { ...seedMail({ now: new Date() }), conversations: [] },
    })
    open({ source })
    await until(() => document.body.textContent?.includes('Nothing to do.'))
  })
})

/** A send that is due soon, whose outcome the source knows `afterMs` later without telling a watcher. */
function slowSend(
  memory: MailSource,
  { delayMs = 300, afterMs = 0, end = 'sent' as OutboxItem['status'] } = {},
): Partial<MailSource> {
  const due = new Map<string, number>()
  return {
    send: async (id, version, key) => {
      const item = await memory.send(id, version, key)
      const at = Date.now() + delayMs
      due.set(item.id, at)
      return { ...item, sendAt: new Date(at).toISOString() }
    },
    outbox: async () =>
      (await memory.outbox()).map((item) => {
        const at = due.get(item.id)
        if (at === undefined || item.status === 'cancelled') return item
        const status = Date.now() < at ? 'queued' : Date.now() < at + afterMs ? 'sending' : end
        const reason = status === 'failed' ? { reason: 'No such address' } : {}
        return { ...item, sendAt: new Date(at).toISOString(), status, ...reason }
      }),
  }
}

const sendDraft = async (id: string): Promise<void> => {
  await openTab('Drafts')
  await openRow(id)
  await until(() => subjectField()?.value !== undefined)
  await press('Send')
}

const later = async (read: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !read(); i += 1) await pause(100)
  expect(read()).toBe(true)
}

describe('a send', () => {
  test('closes the mail at once, and one toast goes from Sending to Sent', async () => {
    // An undo window a slow machine cannot use up before the card is left.
    const { source, memory } = await setup((held) =>
      slowSend(held, { delayMs: 3000, afterMs: 4000 }),
    )
    const draft = await saveNew(memory, { cc: [{ address: 'desk@example.org' }] })
    open({ source })
    await sendDraft(draft.id)
    await until(() => subjectField() === null)
    // The card tells the send until the owner leaves it.
    expect(toasts.filter((toast) => toast.message.startsWith('Sending'))).toEqual([])
    await openTab('Inbox')
    const told = () => toasts.filter((toast) => toast.message.endsWith('to Vera +1'))
    await later(() => told().some((toast) => toast.message.startsWith('Sent ')))
    expect(told().map((toast) => [toast.message, toast.undo !== undefined])).toEqual([
      ['Sending to Vera +1', true],
      ['Sending to Vera +1', false],
      ['Sent to Vera +1', false],
    ])
    expect(new Set(told().map((toast) => toast.key)).size).toBe(1)
  }, 20_000)

  test('names everyone, even where the page hears of the mail before the composer does', async () => {
    const { source, memory } = await setup((held) => ({
      // The answer comes late, after the page has read the outbox.
      send: async (id, version, key) => {
        const item = await held.send(id, version, key)
        await new Promise((done) => setTimeout(done, 200))
        return item
      },
    }))
    const draft = await saveNew(memory, { cc: [{ address: 'desk@example.org' }] })
    open({ source })
    await sendDraft(draft.id)
    await until(() => document.querySelector('[data-slot="sent-card"]'))
    await openTab('Inbox')
    await until(() => toasts.some((toast) => toast.message === 'Sending to Vera +1'))
    expect(toasts.filter((toast) => toast.message === 'Sending to Vera')).toEqual([])
  })

  const card = () => document.querySelector('[data-slot="sent-card"]')
  const cardSays = (words: string) => () => textOf(card() ?? document.body).includes(words)

  test('a new mail leaves its card in the pane, and View in Sent opens the mail', async () => {
    const { source, memory } = await setup()
    // Sends of earlier tests still speak, so this one goes to a name of its own.
    const draft = await saveNew(memory, { to: [{ name: 'Quirin', address: 'quirin@example.com' }] })
    const places = open({ source })
    await sendDraft(draft.id)
    await until(() => card() !== null)
    expect(textOf(card()!)).toContain('Sending to Quirin')
    expect(textOf(card()!)).toContain('The ladders')
    expect(subjectField()).toBeNull()
    // The demo source holds a mail for ten seconds.
    for (let i = 0; i < 200 && !cardSays('Sent to Quirin')(); i += 1) await pause(100)
    expect(textOf(card()!)).toContain('Sent to Quirin')
    expect(document.activeElement).toBe(buttonNamed('Back to inbox')!)
    expect(toasts.filter((toast) => toast.message.endsWith('to Quirin'))).toEqual([])
    await press('View in Sent')
    await until(() => card() === null)
    const [held] = (await memory.list({ sent: true })).items
    expect(held?.subject).toBe('The ladders')
    await until(() => places.at(-1)?.conversation === held?.id)
    expect(places.at(-1)?.tab).toBe('sent')
    await until(() => subject() === 'The ladders')
  }, 30_000)

  test('a reply shows the card in the reply box, and Back to list closes the mail', async () => {
    const { source, todo } = await setup((held) => slowSend(held, {}))
    const row = at(todo, 0)
    open({ source, location: undefined })
    await openRow(row.id)
    await opened(row)
    const box = await until(() => document.querySelector('.ProseMirror'))
    const { commands } = (box as unknown as { editor: EditorHandle }).editor
    await act(async () => commands.insertContent('See you there'))
    await press('Send')
    await until(() => card() !== null)
    expect(textOf(document.body)).not.toContain('See you there')
    await later(cardSays('Sent to'))
    await press('Back to list')
    await until(() => card() === null)
  }, 20_000)

  test('the reply card stays when the sent answer joins the thread', async () => {
    const { source, memory, todo } = await setup()
    const row = at(todo, 0)
    open({ source, location: undefined })
    await openRow(row.id)
    await opened(row)
    const box = await until(() => document.querySelector('.ProseMirror'))
    const { commands } = (box as unknown as { editor: EditorHandle }).editor
    await act(async () => commands.insertContent('Ten suits me'))
    await press('Send')
    await until(() => card() !== null)
    const held = (await memory.conversation(row.id)).messages.length
    // The demo source holds a mail for ten seconds, then appends it to the conversation.
    for (let i = 0; i < 200 && (await memory.conversation(row.id)).messages.length === held; i += 1)
      await pause(100)
    await later(() => textOf(document.body).includes(`${held} earlier message`))
    expect(textOf(card() ?? document.body)).toContain('Sent to')
  }, 30_000)

  for (const [end, state, reason, shown] of [
    ['failed', 'Not sent', 'No such address', 'Send'],
    ['unconfirmed', 'Not confirmed', 'The mail may have left', 'Close'],
  ] as const) {
    test(`the card of one that ends ${end} says why, and Open draft reopens it in place`, async () => {
      const { source, memory } = await setup((held) => slowSend(held, { end }))
      const draft = await saveNew(memory)
      open({ source })
      await sendDraft(draft.id)
      await until(() => card() !== null)
      await later(cardSays(state))
      expect(textOf(card()!)).toContain(reason)
      expect(toasts.filter((toast) => toast.title?.startsWith('Not ') === true)).toEqual([])
      // The list says it only once the card is left.
      expect(document.querySelector('[data-slot="mail-stuck"]')).toBeNull()
      await press('Open draft')
      // A mail that may have left opens with no way to send it again.
      await until(() => card() === null)
      await until(() => buttonNamed(shown))
    }, 20_000)
  }

  test('two mails on their way have a toast each', async () => {
    const { source, memory } = await setup((held) => slowSend(held, { delayMs: 5000 }))
    const first = await saveNew(memory)
    const second = await saveNew(memory, { to: [{ name: 'Ben', address: 'ben@example.com' }] })
    open({ source })
    await sendDraft(first.id)
    await until(() => subjectField() === null)
    await sendDraft(second.id)
    await until(() => document.querySelector('[data-slot="sent-card"]'))
    await openTab('Inbox')
    await until(() => toasts.some((toast) => toast.message === 'Sending to Ben'))
    const keys = toasts.filter((toast) => toast.message.startsWith('Sending')).map((t) => t.key)
    expect(new Set(keys).size).toBe(2)
  })

  test('Undo from another tab opens the reply again with its text', async () => {
    const { source, memory, todo } = await setup()
    const row = at(todo, 0)
    open({ source, location: undefined })
    await openRow(row.id)
    await opened(row)
    const box = await until(() => document.querySelector('.ProseMirror'))
    const { commands } = (box as unknown as { editor: EditorHandle }).editor
    await act(async () => commands.insertContent('See you there'))
    await press('Send')
    // The reply box holds the card.
    await until(() => document.querySelector('[data-slot="sent-card"]'))
    await openTab('Waiting')
    const sending = await until(() => toasts.find((toast) => toast.message.startsWith('Sending')))
    await act(async () => void (await sending.undo?.()))
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'See you there')
    expect((await memory.outbox()).map((item) => item.status)).toEqual(['cancelled'])
  })

  test('Sent keeps the Undo while the mail waits', async () => {
    const { source, memory } = await setup()
    const draft = await saveNew(memory)
    open({ source })
    await sendDraft(draft.id)
    await openTab('Sent')
    const undoButton = await until(() =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-slot="mail-sending"] button')].find(
        (button) => /^Undo · \d+ s$/.test(textOf(button)),
      ),
    )
    await act(async () => undoButton.click())
    await until(() => subjectField()?.value === 'The ladders')
    await until(() => document.querySelector('[data-slot="mail-sending"]') === null)
    expect((await memory.outbox()).map((item) => item.status)).toEqual(['cancelled'])
  })

  test('a Sent row says "To", and its face is the first recipient alone', async () => {
    let shift = 0
    const memory = createMemorySource({
      data: seedMail({ now: new Date() }),
      now: () => Date.now() + shift,
    })
    const draft = await memory.draft.save({
      accountId: 'work',
      conversationId: null,
      mode: 'new',
      to: [
        { name: 'Vera Lind', address: 'vera@example.com' },
        { name: 'Ben Roth', address: 'ben@example.com' },
      ],
      cc: [],
      bcc: [],
      subject: 'The roof hatch',
      text: 'Is it open?',
      html: null,
      attachments: [],
    })
    await memory.send(draft.id, draft.version, 'to-two')
    // Past the ten seconds it waits.
    shift = 60_000
    open({ source: memory, location: { tab: 'sent' } })
    const row = await until(() =>
      [...document.querySelectorAll('[data-slot="mail-row"]')].find((found) =>
        textOf(found).includes('The roof hatch'),
      ),
    )
    expect(row.querySelector('[data-mail-open]')?.getAttribute('aria-label')).toBe(
      'To Vera Lind +1, The roof hatch',
    )
    const face = row.querySelector('[data-slot="avatar"]')!
    expect([face.getAttribute('aria-label'), textOf(face)]).toEqual(['Vera Lind', 'VL'])
  })

  test('stands on top of Sent until the list holds it, never twice', async () => {
    /** Whether the mirror has the mail; until then the sent list does not know of it. */
    let mirrored = false
    let tell = () => {}
    let shift = 0
    const memory = createMemorySource({
      data: seedMail({ now: new Date() }),
      now: () => Date.now() + shift,
    })
    const source: MailSource = {
      ...memory,
      list: async (options) => {
        const page = await memory.list(options)
        if (options?.sent !== true || mirrored) return page
        return { ...page, items: page.items.filter((row) => row.subject !== 'The ladders') }
      },
      watch: (onChange) => {
        tell = () => onChange({ ids: null })
        return memory.watch(onChange)
      },
    }
    const draft = await saveNew(memory)
    const sent = await memory.send(draft.id, draft.version, 'on-top')
    // Past the ten seconds it waits.
    shift = 60_000
    open({ source, location: { tab: 'sent' } })
    const line = () => document.querySelector('[data-slot="mail-sending"]')
    await until(line)
    expect(textOf(line()!)).toBe('SentTo VeraThe ladders')
    const held = (await memory.list({ sent: true })).items[0]!
    expect(held.sent?.outboxIds).toContain(sent.id)
    await until(() => listed().length > 0)
    expect(listed()).not.toContain(held.id)
    mirrored = true
    await act(async () => tell())
    await until(() => line() === null)
    expect(listed().filter((id) => id === held.id)).toHaveLength(1)
  })

  test('that ends without a word to watchers leaves Sent and shows as unsent', async () => {
    let id = ''
    const { source, memory } = await setup((held) => ({
      ...slowSend(held, { end: 'failed', afterMs: 1000 }),
      // The memory source still has it queued by its own clock, and would not list it.
      draft: { ...held.draft, list: async () => (id === '' ? [] : [await held.draft.get(id)]) },
    }))
    const draft = await saveNew(memory)
    id = draft.id
    open({ source })
    await sendDraft(draft.id)
    await openTab('Sent')
    await until(() => document.querySelector('[data-slot="mail-sending"]'))
    await later(() => document.querySelector('[data-slot="mail-stuck"]') !== null)
    expect(document.querySelector('[data-slot="mail-sending"]')).toBeNull()
    expect(textOf(document.querySelector('[data-slot="mail-stuck"]')!)).toContain('No such address')
  }, 20_000)

  for (const [end, title, message, shown] of [
    ['failed', 'Not sent to Vera', 'No such address', 'Send'],
    ['unconfirmed', 'Not confirmed: mail to Vera', 'The mail may have left', 'Close'],
  ] as const) {
    test(`one that ends ${end} says why and offers the draft`, async () => {
      const { source, memory } = await setup((held) => slowSend(held, { end }))
      const draft = await saveNew(memory)
      open({ source })
      await sendDraft(draft.id)
      await until(() => document.querySelector('[data-slot="sent-card"]'))
      await openTab('Waiting')
      const toast = await until(() => toasts.find((entry) => entry.title === title))
      expect(toast.message).toBe(message)
      expect(toast.action?.label).toBe('Open draft')
      await openTab('Inbox')
      await act(async () => toast.action?.run())
      await until(() => textOf(document.body).includes('Can you bring one?'))
      await until(() => buttonNamed(shown))
    }, 20_000)
  }
})
