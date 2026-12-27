import { restoreDom } from '../setup/dom.ts'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'

import { createMemorySource } from '../../src/core/index.ts'
import type { ConversationRow } from '../../src/core/index.ts'
import { MailPage } from '../../src/react/index.ts'
import type { MailLocation, MailPageProps } from '../../src/react/index.ts'
import { Screener } from '../../src/react/screener.tsx'
import type { Route } from '../../src/react/screener.tsx'
import { seedMail } from '../../src/seed/index.ts'

afterAll(async () => {
  // Tiptap destroys an unmounted editor one tick later, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  restoreDom()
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

let toasts: { message: string; undo?: (() => void | Promise<void>) | undefined }[] = []
let unhooks: (() => void)[] = []

beforeEach(() => {
  toasts = []
  unhooks = (['success', 'error'] as const).map((kind) =>
    notify.onShow(kind, ({ message, undo }) => {
      toasts.push({ message: String(message), undo: undo?.revert })
    }),
  )
})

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

async function waitFor(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) return
    await pause(10)
  }
  throw new Error('the condition never held')
}

const textOf = (node: Element): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()

/** The button of a scope with that label, pressed inside act. */
const pressIn = async (scope: string, label: string): Promise<void> => {
  const button = await until(() =>
    [...document.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find(
      (entry) => textOf(entry) === label,
    ),
  )
  await act(async () => button.click())
}

const undo = async (message: string): Promise<void> => {
  const toast = await until(() => toasts.find((entry) => entry.message === message && entry.undo))
  await act(async () => void (await toast.undo?.()))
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
const SCREENER = '[data-slot="screener"]'
const QUESTION = 'New sender'
const screener = (): Element | null => document.querySelector(SCREENER)
const contextText = (): string =>
  textOf(document.querySelector('[data-slot="context-column"]') ?? document.createElement('p'))
const listed = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-mail-open]')].map(
    (row) => row.dataset['mailOpen'] ?? '',
  )
const subject = (): string =>
  textOf(document.querySelector(`${MAIL} h2`) ?? document.createElement('p'))
const opened = (row: ConversationRow) => until(() => subject() === row.subject)

const at = (rows: ConversationRow[], index: number): ConversationRow => {
  const row = rows[index]
  if (row === undefined) throw new Error(`the seed has no row ${index}`)
  return row
}

async function setup() {
  const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
  const { items: todo } = await memory.list({ state: 'todo' })
  return { memory, todo }
}

describe('the screener', () => {
  test('each of the four places is a choice, in order, with what a choice does', () => {
    const chosen: Route[] = []
    mount(<Screener name="Noor" onRoute={(route) => void chosen.push(route)} />)
    const scope = document.querySelector<HTMLElement>(SCREENER)
    if (scope === null) throw new Error('the screener is not drawn')
    expect(textOf(scope)).toContain('New sender Noor. Where should their mail go?')
    expect(textOf(scope)).toContain('Applies to every later mail from them.')
    const labels = ['To do', 'Reading', 'Records', 'Out of sight']
    const buttons = [...scope.querySelectorAll('button')]
    expect(buttons.map(textOf)).toEqual(labels)
    for (const button of buttons) act(() => button.click())
    expect(chosen).toEqual(['todo', 'reading', 'records', 'hidden'])
  })
})

describe('the question on a new undecided sender', () => {
  test('a new undecided sender is asked about on its mail; a decided one is not', async () => {
    const { memory, todo } = await setup()
    const first = at(todo, 0)
    const sender = await memory.senders.get(first.from.address)
    expect([sender.isNew, sender.undecided]).toEqual([true, true])
    open({ source: memory, location: { tab: 'inbox', conversation: first.id } })
    await opened(first)
    const shown = await until(() => screener())
    expect(textOf(shown)).toContain(
      `${QUESTION} ${first.from.name ?? first.from.address}. Where should their mail go?`,
    )
    expect(contextText()).toContain('Asked above')
  })

  test('no question on a mail whose sender is decided', async () => {
    const { memory, todo } = await setup()
    let decided: ConversationRow | undefined
    for (const row of todo) {
      if (!(await memory.senders.get(row.from.address)).undecided) {
        decided = row
        break
      }
    }
    if (decided === undefined) throw new Error('the seed has no decided sender in the inbox')
    open({ source: memory, location: { tab: 'inbox', conversation: decided.id } })
    await opened(decided)
    await pause(50)
    expect(screener()).toBeNull()
  })

  test('a choice sets the route, the context shows it, and Undo asks again', async () => {
    const { memory, todo } = await setup()
    const first = at(todo, 0)
    const address = first.from.address
    open({ source: memory, location: { tab: 'inbox', conversation: first.id } })
    await opened(first)
    await until(() => screener())
    await pressIn(SCREENER, 'Reading')
    await waitFor(async () => (await memory.senders.get(address)).route === 'reading')
    await waitFor(() => screener() === null)
    await until(() => contextText().includes('Goes to Reading') || null)

    await undo('Goes to Reading')
    await waitFor(async () => (await memory.senders.get(address)).route === null)
    await until(() => screener())
  })

  test('Out of sight sets the route and opens the next mail', async () => {
    const { memory, todo } = await setup()
    const first = at(todo, 0)
    const places = open({ source: memory, location: { tab: 'inbox', conversation: first.id } })
    await opened(first)
    const ids = await until(() => (listed().includes(first.id) ? listed() : null))
    const nextId = ids[ids.indexOf(first.id) + 1]
    expect(nextId).toBeDefined()
    await until(() => screener())
    await pressIn(SCREENER, 'Out of sight')
    await waitFor(async () => (await memory.senders.get(first.from.address)).route === 'hidden')
    await until(() => places.at(-1)?.conversation === nextId || null)
  })
})
