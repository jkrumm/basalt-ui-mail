// First: the window stands before anything below is imported.
import { restoreDom } from '../setup/dom.ts'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'

import { createMemorySource } from '../../src/core/index.ts'
import type { MailSource } from '../../src/core/index.ts'
import { MailPage } from '../../src/react/index.ts'
import type { MailLocation, MailPageProps } from '../../src/react/index.ts'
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

const calls = { classify: [] as unknown[], act: [] as string[], undo: 0, suggest: 0, task: 0 }

beforeEach(() => {
  Object.assign(calls, { classify: [], act: [], undo: 0, suggest: 0, task: 0 })
})

async function setup(props: Partial<MailPageProps> = {}) {
  const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
  const source: MailSource = {
    ...memory,
    act: (ids, action, key) => {
      if (action.type !== 'read') calls.act.push(action.type)
      return memory.act(ids, action, key)
    },
    classify: (ids, verdict, key) => {
      calls.classify.push(verdict)
      return memory.classify(ids, verdict, key)
    },
    undo: (token) => {
      calls.undo += 1
      return memory.undo(token)
    },
    suggest: (id) => {
      calls.suggest += 1
      return memory.suggest(id)
    },
  }
  const [fresh, todo] = await Promise.all([
    memory.list({ state: 'new' }),
    memory.list({ state: 'todo' }),
  ])
  const rows = [...fresh.items, ...todo.items]
  const place: { now: MailLocation } = { now: { tab: 'inbox' } }
  mount(
    <>
      <MailPage
        source={source}
        onLocationChange={(next) => {
          place.now = next
        }}
        createTask={async () => {
          calls.task += 1
          return { ref: 't-1', href: '#t-1', title: 'Task' }
        }}
        {...props}
      />
      <ToastHost />
    </>,
  )
  await until(() => row(rows[0]!.id))
  return { rows, place }
}

const row = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-mail-open="${id}"]`)

/** One press where the focus is, or on `target`. */
async function hit(key: string, init: KeyboardEventInit = {}, target?: EventTarget): Promise<void> {
  const at = target ?? document.activeElement ?? document.body
  for (const type of ['keydown', 'keyup']) {
    await act(async () => {
      at.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init }))
    })
  }
  await pause(20)
}

const box = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-slot="composer"] [role="textbox"]')
const dialog = (name: string): Element | undefined =>
  [...document.querySelectorAll('[role="dialog"]')].find((node) => textOf(node).includes(name))
const item = (label: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (node) => textOf(node) === label,
  )
const toast = (message: string) => until(() => toasts.find((entry) => entry.message === message))

/** The first mail of the inbox, open with its reply box. */
async function opened(props: Partial<MailPageProps> = {}) {
  const page = await setup(props)
  await hit('j')
  await until(box)
  return page
}

describe('the keys of MailPage', () => {
  test('j opens the next conversation, one row per press', async () => {
    const { rows, place } = await setup()
    await hit('j')
    expect(place.now.conversation).toBe(rows[0]!.id)
    await hit('j')
    expect(place.now.conversation).toBe(rows[1]!.id)
  })

  test('j with the focus in the list moves one row, and the focus with it', async () => {
    const { rows, place } = await setup()
    await act(async () => row(rows[0]!.id)!.click())
    row(rows[0]!.id)!.focus()
    await hit('j')
    expect(place.now.conversation).toBe(rows[1]!.id)
    expect(document.activeElement?.getAttribute('data-mail-open')).toBe(rows[1]!.id)
  })

  test('k opens the previous conversation', async () => {
    const { rows, place } = await setup()
    await hit('j')
    await hit('j')
    await hit('k')
    expect(place.now.conversation).toBe(rows[0]!.id)
  })

  test('Enter opens the first conversation, and leaves a button its own Enter', async () => {
    const { rows, place } = await setup()
    await hit('Enter', {}, await until(() => buttonNamed('Write')))
    expect(place.now.conversation).toBeUndefined()
    await hit('Enter')
    expect(place.now.conversation).toBe(rows[0]!.id)
  })

  test('e marks the open mail done, once', async () => {
    const { rows, place } = await opened()
    await hit('e')
    await toast('Done')
    expect(calls.act).toEqual(['state'])
    expect(place.now.conversation).toBe(rows[1]!.id)
  })

  test('z takes the last act back, once', async () => {
    const { rows, place } = await opened()
    await hit('e')
    await toast('Done')
    await hit('z')
    await until(() => place.now.conversation === rows[0]!.id)
    await hit('z')
    expect(calls.undo).toBe(1)
  })

  test('r puts the focus in the reply box', async () => {
    await opened()
    await hit('r')
    await until(() => document.activeElement === box())
  })

  test('a answers all', async () => {
    await opened()
    await hit('a')
    await until(() => document.activeElement === box())
  })

  test('f opens a forward with its recipient fields', async () => {
    await opened()
    await hit('f')
    await until(() => document.querySelector('[data-slot="composer"] input'))
  })

  test('d asks for a draft reply', async () => {
    await opened()
    await hit('d')
    await until(() => calls.suggest === 1)
  })

  test('t makes a task', async () => {
    await opened()
    await hit('t')
    await toast('Task made')
    expect(calls.task).toBe(1)
  })

  test('s opens the snooze menu, where the other keys rest', async () => {
    await opened()
    await hit('s')
    await until(() => dialog('Tomorrow'))
    await hit('e')
    expect(calls.act).toEqual([])
  })

  test('m opens the More menu on its Move to targets', async () => {
    await opened()
    await hit('m')
    await until(() => item('To do'))
  })

  test('? lists the keys', async () => {
    await setup()
    await hit('?', { shiftKey: true })
    await until(() => dialog('Keyboard shortcuts'))
  })

  test('? does nothing for a host with its own list', async () => {
    await setup({ keyboardHelp: false })
    await hit('?', { shiftKey: true })
    expect(dialog('Keyboard shortcuts')).toBeUndefined()
  })

  test('/ focuses the search box, and h is not taken', async () => {
    await opened()
    const slash = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })
    await act(async () => void document.body.dispatchEvent(slash))
    expect(slash.defaultPrevented).toBe(true)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Search mail')
    const h = new KeyboardEvent('keydown', { key: 'h', bubbles: true, cancelable: true })
    await act(async () => void document.body.dispatchEvent(h))
    expect(h.defaultPrevented).toBe(false)
  })

  test('typing "e" in the reply box does nothing', async () => {
    await opened()
    box()!.focus()
    await hit('e')
    expect(calls.act).toEqual([])
  })

  test('a modifier or a held key does nothing', async () => {
    const { place } = await setup()
    await hit('j', { ctrlKey: true })
    await hit('j', { metaKey: true })
    await hit('j', { repeat: true })
    expect(place.now.conversation).toBeUndefined()
  })

  test('a key over an HTML mail reaches the page through the frame element', async () => {
    const { place, rows } = await opened()
    const frame = document.createElement('iframe')
    document.querySelector('[data-slot="conversation-view"]')!.append(frame)
    await hit('j', {}, frame)
    expect(place.now.conversation).toBe(rows[1]!.id)
    frame.remove()
  })
})

describe('the More menu', () => {
  const TARGETS = [
    ['To do', { lane: 'people', state: 'todo' }],
    ['New', { lane: 'people', state: 'new' }],
    ['Waiting for them', { lane: 'people', state: 'waiting' }],
    ['Reading', { lane: 'reading' }],
    ['Updates', { lane: 'records' }],
    ['Out of sight', { lane: 'noise' }],
  ] as const

  for (const [label, verdict] of TARGETS) {
    test(`Move to ${label} calls classify once and offers Undo`, async () => {
      await opened()
      await hit('m')
      const target = await until(() => item(label))
      await act(async () => target.click())
      const said = await toast(`Moved to ${label}`)
      expect(said.undo).toBeDefined()
      expect(calls.classify).toEqual([verdict])
    })
  }

  test('a waiting mail moved out of the lane people leaves the Waiting tab', async () => {
    const { place } = await setup()
    const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((node) =>
      textOf(node).startsWith('Waiting'),
    )!
    await act(async () => tab.click())
    await until(() => place.now.tab === 'waiting')
    await pause(50)
    await hit('j', {}, document.body)
    const first = await until(() => place.now.conversation)
    await hit('m')
    const target = await until(() => item('Reading'))
    await act(async () => target.click())
    await until(() => place.now.conversation !== first)
    await until(() => row(first) === null)
  })

  for (const [label, type, message] of [
    ['Mark unread', 'unread', 'Marked unread'],
    ['Trash', 'trash', 'Moved to trash'],
    ['Spam', 'spam', 'Marked as spam'],
  ] as const) {
    test(`${label} acts once and offers Undo`, async () => {
      await opened()
      await hit('m')
      const target = await until(() => item(label))
      await act(async () => target.click())
      expect((await toast(message)).undo).toBeDefined()
      expect(calls.act).toEqual([type])
    })
  }
})
