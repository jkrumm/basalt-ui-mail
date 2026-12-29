import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { Window } from 'happy-dom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'

import type { ConversationRow } from '../../src/core/index.ts'
import { ConversationList } from '../../src/react/index.ts'
import type { ConversationListProps } from '../../src/react/index.ts'

// No global DOM for the suite: this file installs a happy-dom window for its own tests and restores the globals after.
const win = new Window({ url: 'http://localhost/' })
const installed: Record<string, unknown> = {
  window: win,
  document: win.document,
  navigator: win.navigator,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLFieldSetElement: win.HTMLFieldSetElement,
  HTMLFormElement: win.HTMLFormElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  MouseEvent: win.MouseEvent,
  Event: win.Event,
  getComputedStyle: win.getComputedStyle.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
}
const previous = new Map<string, PropertyDescriptor | undefined>()

// happy-dom lays nothing out, and the virtual window reads the scroller's height as 0 and draws no rows. Only the
// scroller is given a 640 px height, which is the list's own bound; every other box stays 0.
const SCROLLER_HEIGHT = 640

beforeAll(() => {
  for (const size of ['offsetHeight', 'clientHeight'] as const) {
    Object.defineProperty(win.HTMLElement.prototype, size, {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset['slot'] === 'virtual-list' ? SCROLLER_HEIGHT : 0
      },
    })
  }
  for (const [key, value] of Object.entries(installed)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
})

afterAll(async () => {
  // React and UI SDK run scheduled work a tick after the last unmount, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

let root: Root | undefined
let container: HTMLElement | undefined

function mount(props: ConversationListProps): HTMLElement {
  const node = document.createElement('div')
  document.body.append(node)
  container = node
  root = createRoot(node)
  act(() => root?.render(<ConversationList {...props} />))
  return node
}

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
})

function row(id: string, over: Partial<ConversationRow> = {}): ConversationRow {
  return {
    id,
    accountId: 'account-1',
    subject: `Subject ${id}`,
    snippet: `Opening ${id}`,
    from: { name: `Sender ${id}`, address: `${id}@example.com` },
    count: 1,
    unread: false,
    starred: false,
    hasAttachments: false,
    at: '2026-12-24T10:00:00.000Z',
    lane: 'people',
    folder: 'inbox',
    state: 'todo',
    setBy: 'rule',
    insight: null,
    ...over,
  }
}

const now = new Date('2026-12-24T12:00:00.000Z')
const base = (
  rows: ConversationRow[],
  over: Partial<ConversationListProps> = {},
): ConversationListProps => ({
  rows,
  now,
  onOpen: () => {},
  onDone: () => {},
  onSnooze: () => {},
  ...over,
})

const textOf = (node: Element): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()

describe('the line of a row', () => {
  test('the ask, else the summary, else the opening words', () => {
    const node = mount(
      base([
        row('a', {
          insight: { ask: 'Sign the lease', summary: 'Summary A', due: null, facts: [] },
        }),
        row('b', { insight: { ask: null, summary: 'Summary B', due: null, facts: [] } }),
        row('c', { insight: null }),
      ]),
    )
    const text = textOf(node)
    expect(text).toContain('Sign the lease')
    expect(text).not.toContain('Summary A')
    expect(text).toContain('Summary B')
    expect(text).not.toContain('Opening b')
    expect(text).toContain('Opening c')
  })
})

describe('the row text and the error', () => {
  test('a mail with no subject says so, as the open mail does', () => {
    const node = mount(base([row('a', { subject: '  ' })]))
    expect(textOf(node)).toContain('(no subject)')
  })

  test('a failed list names its folder, as its tab does', () => {
    const node = mount(base([], { label: 'Waiting', phase: { tag: 'error' } }))
    expect(textOf(node)).toContain('Could not load “Waiting”')
  })
})

describe('the inbox groups', () => {
  test('New, then To do, each with its count', () => {
    const node = mount(
      base(
        [row('t1', { state: 'todo' }), row('t2', { state: 'todo' }), row('n1', { state: 'new' })],
        { groups: 'inbox' },
      ),
    )
    const headers = [...node.querySelectorAll('[data-slot="mail-list-header"]')].map(textOf)
    expect(headers).toHaveLength(2)
    expect(headers[0]).toContain('New')
    expect(headers[0]).toContain('1')
    expect(headers[1]).toContain('To do')
    expect(headers[1]).toContain('2')
  })
})

describe('the New rows', () => {
  test('a new row sets its sender in the heavier weight, a to-do row does not', () => {
    const node = mount(
      base([row('n1', { state: 'new' }), row('t1', { state: 'todo' })], { groups: 'inbox' }),
    )
    const senderOf = (name: string) =>
      [...node.querySelectorAll('*')].find(
        (el) => el.childElementCount === 0 && el.textContent === name,
      )
    expect(senderOf('Sender n1')?.className).toContain('font-medium')
    expect(senderOf('Sender t1')?.className).not.toContain('font-medium')
  })
})

describe('the row actions', () => {
  test('Done calls onDone with the row id', () => {
    const onDone = mock((_id: string) => {})
    const node = mount(base([row('t1'), row('t2')], { onDone }))
    const done = node.querySelectorAll<HTMLButtonElement>('button[aria-label="Done"]')
    act(() => done[0]?.click())
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone.mock.calls[0]?.[0]).toBe('t1')
  })

  test('Snooze calls onSnooze with the row id', () => {
    const onSnooze = mock((_id: string) => {})
    const node = mount(base([row('t1'), row('t2')], { onSnooze }))
    const snooze = node.querySelectorAll<HTMLButtonElement>('button[aria-label="Snooze"]')
    act(() => snooze[1]?.click())
    expect(onSnooze.mock.calls[0]?.[0]).toBe('t2')
  })
})

describe('the load more', () => {
  test('onLoadMore is asked while more mail exists', () => {
    const onLoadMore = mock(() => {})
    mount(base([row('t1')], { hasMore: true, onLoadMore }))
    expect(onLoadMore).toHaveBeenCalled()
  })
})
