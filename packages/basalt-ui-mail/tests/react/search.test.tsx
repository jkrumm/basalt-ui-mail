import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from 'bun:test'
import { Window } from 'happy-dom'
import type { ReactElement } from 'react'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'

import { createMemorySource } from '../../src/core/index.ts'
import type { MailSource } from '../../src/core/index.ts'
import { MailPage } from '../../src/react/index.ts'
import type { MailLocation } from '../../src/react/index.ts'
import { SEARCH_DEBOUNCE_MS } from '../../src/react/search.tsx'
import { seedMail } from '../../src/seed/index.ts'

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

// The toast is basalt-ui's own and needs a DOM at import time, so what it was given is taken where its host receives it.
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

type Over = (memory: MailSource) => Partial<MailSource>

async function setup(over: Over = () => ({})) {
  const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
  const source: MailSource = { ...memory, ...over(memory) }
  const [todo, reading] = await Promise.all([
    memory.list({ state: 'todo' }),
    memory.list({ lane: 'reading' }),
  ])
  return { memory, source, todo: todo.items, reading: reading.items, counts: todo.counts }
}

/** The page as a host that keeps the address it is given, as a router does. */
function Hosted({
  source,
  start,
  places,
}: {
  source: MailSource
  start: MailLocation
  places: MailLocation[]
}): ReactElement {
  const [location, setLocation] = useState(start)
  return (
    <>
      <MailPage
        source={source}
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

/** Mounts the page; the returned list holds every address it asked its host to move to. */
function hosted(source: MailSource, start: MailLocation): MailLocation[] {
  const places: MailLocation[] = []
  mount(<Hosted source={source} start={start} places={places} />)
  return places
}

const listed = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-mail-open]')].map(
    (row) => row.dataset['mailOpen'] ?? '',
  )

/**
 * Types into the search box. happy-dom hands the native `input` event to the mount node but not to React's change
 * handler, so the handler is called with the event a browser sends, and the box holds the typed value first.
 */
const typeSearch = async (text: string): Promise<void> => {
  const box = await until(() =>
    document.querySelector<HTMLInputElement>('input[aria-label="Search mail"]'),
  )
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  const key = Object.keys(box).find((name) => name.startsWith('__reactProps')) ?? ''
  const props = (box as unknown as Record<string, { onChange?: (event: unknown) => void }>)[key]
  await act(async () => {
    setValue?.call(box, text)
    props?.onChange?.({ currentTarget: box, target: box, nativeEvent: new Event('input') })
  })
}

/** Calls the box's own handler for a key or for leaving it, without waiting. */
const pressInSearch = async (type: 'keydown' | 'blur', key?: string): Promise<void> => {
  const box = document.querySelector<HTMLInputElement>('input[aria-label="Search mail"]')
  if (box === null) throw new Error('no search box')
  const name = Object.keys(box).find((prop) => prop.startsWith('__reactProps')) ?? ''
  const props = (box as unknown as Record<string, Record<string, (event: unknown) => void>>)[name]
  await act(async () => {
    props?.[type === 'blur' ? 'onBlur' : 'onKeyDown']?.({
      key,
      currentTarget: box,
      target: box,
      nativeEvent: new KeyboardEvent('keydown', { key }),
      preventDefault: () => {},
    })
  })
}

const chip = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => textOf(button) === label,
  )

const chipOn = (label: string): boolean => chip(label)?.getAttribute('aria-pressed') === 'true'

describe('search in the mail bar', () => {
  test('the box waits for the pause, then commits once', async () => {
    const { source } = await setup()
    const places = hosted(source, { tab: 'inbox' })
    await until(() => listed().length > 0)
    // The debounce's timers run on a fake clock that moves only when the test advances it, so a loaded host cannot fire them early.
    jest.useFakeTimers()
    try {
      await typeSearch('c')
      await typeSearch('co')
      await typeSearch('contract')
      await act(async () => jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS / 2))
      expect(places).toEqual([])
      await act(async () => jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS / 2))
      expect(places).toEqual([{ tab: 'inbox', query: 'contract' }])
    } finally {
      jest.useRealTimers()
    }
  })

  test('Enter and leaving the box commit at once', async () => {
    const { source } = await setup()
    const places = hosted(source, { tab: 'inbox' })
    await until(() => listed().length > 0)
    await typeSearch('contract')
    await pressInSearch('keydown', 'Enter')
    expect(places).toEqual([{ tab: 'inbox', query: 'contract' }])
    await typeSearch('contracts')
    await pressInSearch('blur')
    expect(places.at(-1)?.query).toBe('contracts')
  })

  test('a query lists the mail of every lane and state, newest first', async () => {
    const { source, memory } = await setup()
    const expected = (await memory.list({ query: 'contract' })).items.map((row) => row.id)
    hosted(source, { tab: 'waiting', query: 'contract' })
    await until(() => listed().length > 0)
    expect(listed()).toEqual(expected.slice(0, listed().length))
  })

  test('a chip adds its operator beside the typed terms, and takes it off again', async () => {
    const { source } = await setup()
    const places = hosted(source, { tab: 'inbox', query: 'from:quill' })
    await until(() => chip('Unread') !== undefined)
    expect(chipOn('Unread')).toBe(false)
    await act(async () => chip('Unread')?.click())
    await until(() => places.at(-1)?.query === 'from:quill is:unread')
    await until(() => chipOn('Unread'))
    await act(async () => chip('Unread')?.click())
    await until(() => places.at(-1)?.query === 'from:quill')
    await until(() => !chipOn('Unread'))
  })

  test('clearing the box returns to the tab, and a result keeps the query', async () => {
    const { source, memory } = await setup()
    const waiting = (await memory.list({ state: 'waiting' })).items.map((row) => row.id)
    expect(waiting.length).toBeGreaterThan(0)
    const places = hosted(source, { tab: 'waiting' })
    await until(() => listed().length > 0)
    await typeSearch('contract')
    await until(() => places.at(-1)?.query === 'contract')
    await typeSearch('')
    expect(places.at(-1)?.query).toBe('')
    await until(() => listed()[0] === waiting[0])
    expect(listed()).toEqual(waiting.slice(0, listed().length))
    expect(places.at(-1)?.tab).toBe('waiting')
  })

  test('a query no mail answers says so, with no row', async () => {
    const { source } = await setup()
    hosted(source, { tab: 'inbox' })
    await until(() => listed().length > 0)
    await typeSearch('zzzz')
    await until(() => document.body.textContent?.includes('Nothing found.'))
    expect(listed()).toEqual([])
  })
})

describe('search on the Reading tab', () => {
  test("a person's mail opened from a search keeps its reply", async () => {
    const { source, memory } = await setup()
    const person = (await memory.list({ query: 'contract' })).items.find(
      (row) => row.lane === 'people',
    )
    if (person === undefined) throw new Error('the seed has no people mail about the contract')
    hosted(source, { tab: 'reading', query: 'contract', conversation: person.id })
    await until(() =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].some(
        (button) => textOf(button) === 'Reply',
      ),
    )
  })
})
