// First: the window stands before the react imports below, so the menu draws.
import { restoreDom } from '../setup/dom.ts'
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { Window } from 'happy-dom'
import type { ReactElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'

import type {
  Conversation,
  ConversationRow,
  Link,
  MailAccount,
  Message,
  Sender,
} from '../../src/core/index.ts'
import { ContextColumn, ConversationView } from '../../src/react/index.ts'
import type { ContextColumnProps } from '../../src/react/index.ts'
import { SnoozeChoices, presetsAt } from '../../src/react/snooze.tsx'

// No global DOM for the suite: this file installs a happy-dom window for its own tests and restores the globals after.
const win = new Window({ url: 'http://localhost/' })
const installed: Record<string, unknown> = {
  window: win,
  document: win.document,
  navigator: win.navigator,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  MouseEvent: win.MouseEvent,
  Event: win.Event,
  MutationObserver: win.MutationObserver,
  ResizeObserver: win.ResizeObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
}
const previous = new Map<string, PropertyDescriptor | undefined>()

beforeAll(() => {
  for (const [key, value] of Object.entries(installed)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
})

afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
  restoreDom()
})

let root: Root | undefined
let container: HTMLElement | undefined

function mount(element: ReactElement): HTMLElement {
  const node = document.createElement('div')
  document.body.append(node)
  container = node
  root = createRoot(node)
  act(() => root?.render(element))
  return node
}

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
})

const textOf = (node: Element): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()

function buttonNamed(scope: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => textOf(button) === label,
  )
}

function message(id: string, over: Partial<Message> = {}): Message {
  return {
    id,
    from: { name: 'Anna Berg', address: 'anna@example.com' },
    to: [{ name: null, address: 'owner@example.com' }],
    cc: [],
    at: '2026-12-24T09:00:00.000Z',
    text: 'Hello there',
    html: null,
    blockedImages: 0,
    outgoing: false,
    quoted: [],
    attachments: [],
    ...over,
  }
}

function conversation(
  messages: Message[],
  rowOver: Partial<ConversationRow> = {},
  links: Link[] = [],
): Conversation {
  return {
    row: {
      id: 'c1',
      accountId: 'account-1',
      subject: 'Lease renewal',
      snippet: 'Hello there',
      from: { name: 'Anna Berg', address: 'anna@example.com' },
      count: messages.length,
      unread: false,
      starred: false,
      hasAttachments: false,
      at: '2026-12-24T09:00:00.000Z',
      lane: 'people',
      folder: 'inbox',
      state: 'todo',
      setBy: 'rule',
      insight: null,
      ...rowOver,
    },
    messages,
    links,
    draftId: null,
  }
}

function view(over: Partial<Parameters<typeof ConversationView>[0]> = {}): ReactElement {
  return (
    <ConversationView
      conversation={conversation([message('m1')])}
      onReply={() => {}}
      onDone={() => {}}
      onSnooze={() => {}}
      now={new Date(2026, 11, 24, 10, 0)}
      {...over}
    />
  )
}

describe('the subject tag', () => {
  test('a due day names its weekday, before a plain ask', () => {
    const node = mount(
      view({
        conversation: conversation([message('m1')], {
          insight: { ask: 'Sign the lease', summary: null, due: '2026-12-25', facts: [] },
        }),
      }),
    )
    const text = textOf(node)
    expect(text).toContain('due Fri')
    expect(text).not.toContain('asks you')
  })

  test('an ask alone reads asks you', () => {
    const node = mount(
      view({
        conversation: conversation([message('m1')], {
          insight: { ask: 'Sign the lease', summary: null, due: null, facts: [] },
        }),
      }),
    )
    expect(textOf(node)).toContain('asks you')
  })
})

describe('the earlier messages', () => {
  test('they stay unmounted until asked for', () => {
    const node = mount(
      view({
        conversation: conversation([message('m1'), message('m2'), message('m3')]),
      }),
    )
    expect(node.querySelectorAll('[data-slot="mail-thread"] button')).toHaveLength(1)
    const more = buttonNamed(node, '2 earlier messages')
    expect(more).toBeDefined()
    act(() => more?.click())
    expect(node.querySelectorAll('[data-slot="mail-thread"] button')).toHaveLength(3)
    expect(buttonNamed(node, '2 earlier messages')).toBeUndefined()
  })
})

describe('the quoted text', () => {
  test('a text body hides its quoted part behind a disclosure', () => {
    const body = 'New terms attached.\n\n> Old line one'
    const node = mount(
      view({
        conversation: conversation([
          message('m1', { text: body, quoted: [[body.indexOf('>'), body.length]] }),
        ]),
      }),
    )
    expect(textOf(node)).toContain('New terms attached.')
    expect(textOf(node)).not.toContain('Old line one')
    const show = buttonNamed(node, 'Show quoted text')
    expect(show).toBeDefined()
    act(() => show?.click())
    expect(textOf(node)).toContain('Old line one')
    expect(buttonNamed(node, 'Hide quoted text')).toBeDefined()
  })
})

describe('the HTML body', () => {
  test('a message with html is framed, one without is text', () => {
    const framed = mount(
      view({ conversation: conversation([message('m1', { html: '<p>Rich</p>' })]) }),
    )
    expect(framed.querySelector('[data-slot="html-frame"]')).not.toBeNull()
    act(() => root?.unmount())
    container?.remove()
    const plain = mount(view())
    expect(plain.querySelector('[data-slot="html-frame"]')).toBeNull()
    expect(textOf(plain)).toContain('Hello there')
  })
})

describe('the snooze presets on a fixed clock', () => {
  test('the morning offers Tonight, Tomorrow and Monday, each at its wall time', () => {
    const labels = presetsAt(new Date(2026, 11, 24, 10, 0)).map((preset) => [
      preset.label,
      preset.at.toISOString(),
    ])
    expect(labels).toEqual([
      ['Tonight 18:00', new Date(2026, 11, 24, 18, 0).toISOString()],
      ['Tomorrow 08:00', new Date(2026, 11, 25, 8, 0).toISOString()],
      ['Next week Monday 08:00', new Date(2026, 11, 28, 8, 0).toISOString()],
    ])
  })

  test('Tonight is hidden from 17:00 on', () => {
    const labels = presetsAt(new Date(2026, 11, 24, 17, 30)).map((preset) => preset.label)
    expect(labels).toEqual(['Tomorrow 08:00', 'Next week Monday 08:00'])
  })

  test('Next week Monday is the Monday after a Monday, not that day', () => {
    const monday = presetsAt(new Date(2026, 11, 28, 9, 0)).at(-1)
    expect(monday?.at.toISOString()).toBe(new Date(2027, 0, 4, 8, 0).toISOString())
  })

  test('a preset picks its moment and closes the menu', () => {
    const onSnooze = mock((_until: string) => {})
    const onDone = mock(() => {})
    const node = mount(
      <SnoozeChoices now={new Date(2026, 11, 24, 10, 0)} onSnooze={onSnooze} onDone={onDone} />,
    )
    act(() => buttonNamed(node, 'Tomorrow 08:00')?.click())
    expect(onSnooze.mock.calls[0]?.[0]).toBe(new Date(2026, 11, 25, 8, 0).toISOString())
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})

describe('the reply options', () => {
  const owner = 'owner@example.com'
  const cc = { name: null, address: 'front.desk@example.org' }
  const bob = { name: null, address: 'bob@example.org' }
  const second = 'robin2@example.com'
  const accountAt = (address: string): MailAccount => ({
    id: address,
    address,
    health: 'ok',
    syncedAt: null,
  })

  async function replyItems(
    messages: Message[],
    accounts: readonly MailAccount[] = [accountAt(owner)],
  ): Promise<string[]> {
    mount(view({ conversation: conversation(messages), accounts }))
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Reply options"]')?.click(),
    )
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(textOf)
  }

  test('Reply all shows when a third address is on the latest mail', async () => {
    const items = await replyItems([
      message('m1', { to: [{ name: null, address: owner }], cc: [cc] }),
    ])
    expect(items).toContain('Reply all')
    expect(items).toContain('Forward')
  })

  test('Reply all follows the mail it answers, not a later one from the owner', async () => {
    const items = await replyItems([
      message('m1', { to: [{ name: null, address: owner }] }),
      message('m2', {
        from: { name: null, address: owner },
        to: [{ name: null, address: 'anna@example.com' }],
        cc: [cc],
        outgoing: true,
      }),
    ])
    expect(items).not.toContain('Reply all')
  })

  test('Reply all shows for a Cc the owner wrote to after the mail it answers', async () => {
    const items = await replyItems([
      message('m1', { to: [{ name: null, address: owner }], cc: [bob] }),
      message('m2', {
        from: { name: null, address: owner },
        to: [{ name: null, address: bob.address }],
        outgoing: true,
      }),
    ])
    expect(items).toContain('Reply all')
  })

  test('Reply all leaves out another account of the owner', async () => {
    const items = await replyItems(
      [
        message('m1', {
          to: [{ name: null, address: owner }],
          cc: [{ name: null, address: second }],
        }),
      ],
      [accountAt(owner), accountAt(second)],
    )
    expect(items).not.toContain('Reply all')
  })

  test('Reply all does not show when only the sender and the owner are on the mail', async () => {
    const items = await replyItems([message('m1', { to: [{ name: null, address: owner }] })])
    expect(items).not.toContain('Reply all')
    expect(items).toContain('Forward')
  })
})

describe('the actions', () => {
  test('no Task without onTask', () => {
    const without = mount(view())
    expect(buttonNamed(without, 'Task')).toBeUndefined()
    act(() => root?.unmount())
    container?.remove()
    const onTask = mock(() => {})
    const withTask = mount(view({ onTask }))
    act(() => buttonNamed(withTask, 'Task')?.click())
    expect(onTask).toHaveBeenCalledTimes(1)
  })
})

describe('the context column', () => {
  const sender: Sender = {
    address: 'anna@example.com',
    route: null,
    images: false,
    isNew: false,
    undecided: true,
  }

  test('empty sections are not drawn; the sender always is', () => {
    const node = mount(
      <ContextColumn
        conversation={conversation([message('m1')])}
        sender={sender}
        onRoute={() => {}}
      />,
    )
    const text = textOf(node)
    expect(text).not.toContain('In short')
    expect(text).not.toContain('Facts')
    expect(text).not.toContain('Linked')
    expect(text).toContain('Sender')
    expect(text).toContain('Where their mail goes is not decided')
  })

  test('the sections with content are drawn', () => {
    const node = mount(
      <ContextColumn
        conversation={conversation([message('m1')], {
          insight: {
            ask: 'Sign the lease',
            summary: null,
            due: null,
            facts: [{ label: 'Rent', value: '1 200 EUR' }],
          },
        })}
        sender={{ ...sender, route: 'reading', undecided: false }}
        onRoute={() => {}}
      />,
    )
    const text = textOf(node)
    expect(text).toContain('In short')
    expect(text).toContain('Sign the lease')
    expect(text).toContain('Facts')
    expect(text).toContain('Rent')
    expect(text).toContain('Goes to Reading')
  })

  // The menu opens in a portal, which this window cannot show.
  test('the route offers Change, Decide while there is none, and nothing where it cannot be set', () => {
    const labels = (props: Partial<ContextColumnProps>): string[] => {
      const node = mount(
        <ContextColumn conversation={conversation([message('m1')])} sender={sender} {...props} />,
      )
      const found = [...node.querySelectorAll('button')].map(textOf)
      act(() => root?.unmount())
      return found
    }
    const onRoute = (): void => {}
    expect(labels({ onRoute, sender: { ...sender, route: 'reading' } })).toEqual(['Change'])
    expect(labels({ onRoute, sender: { ...sender, route: null } })).toEqual(['Decide'])
    expect(labels({})).toEqual([])
  })

  test('Make a task shows only without a linked task', () => {
    const onTask = mock(() => {})
    const bare = mount(
      <ContextColumn
        conversation={conversation([message('m1')])}
        sender={sender}
        onTask={onTask}
        onRoute={() => {}}
      />,
    )
    act(() => buttonNamed(bare, 'Make a task')?.click())
    expect(onTask).toHaveBeenCalledTimes(1)
    act(() => root?.unmount())
    container?.remove()
    const linked = mount(
      <ContextColumn
        conversation={conversation([message('m1')], {}, [
          { kind: 'task', ref: 't-1', href: '/tasks/t-1', title: 'Send deposit' },
        ])}
        sender={sender}
        onTask={onTask}
        onRoute={() => {}}
      />,
    )
    expect(buttonNamed(linked, 'Make a task')).toBeUndefined()
    expect(textOf(linked)).toContain('Send deposit')
  })
})
