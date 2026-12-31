import { restoreDom } from '../setup/dom.ts'

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'

import { createMemorySource } from '../../src/core/index.ts'
import type { ConversationRow, MailSource } from '../../src/core/index.ts'
import { MAILBOXES, MailPage } from '../../src/react/index.ts'
import type { MailLocation, MailPageProps } from '../../src/react/index.ts'
import { todoFirst } from '../setup/mail.ts'

/** A phone's width: the size class basalt-ui reads through `matchMedia`. */
const PHONE_PX = 390

beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setViewport(size: { width: number }): void } }
  ).happyDOM.setViewport({ width: PHONE_PX })
})

afterAll(async () => {
  // Tiptap destroys an unmounted editor one tick later, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  restoreDom()
})

let mounted: { root: Root; node: HTMLElement } | undefined

afterEach(() => {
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

const find = (selector: string, text?: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(
    (node) => text === undefined || node.textContent?.trim() === text,
  )

const click = async (selector: string, text?: string): Promise<void> => {
  const node = await until(() => find(selector, text))
  await act(async () => node.click())
}

const row = (id: string) => `[data-mail-open="${id}"]`
/** The button of the bar that lists the boxes. */
const BOXES = 'button[aria-label^="Mailbox: "]'
const MAIL = '[data-slot="conversation-view"]'
const SHEET = '[data-name="sheet-content"]'

const tasked: string[] = []

/** The page under a host that keeps the place it is told, as a router does. */
async function open(
  conversation?: (todo: ConversationRow[]) => string,
  navigation?: MailPageProps['navigation'],
) {
  const source: MailSource = createMemorySource({ data: todoFirst() })
  const { items: todo } = await source.list({ state: 'todo' })
  const places: MailLocation[] = []
  const first: MailLocation = { tab: 'inbox', conversation: conversation?.(todo) }
  function Host(): ReactElement {
    const [location, setLocation] = useState(first)
    return (
      <MailPage
        source={source}
        navigation={navigation}
        location={location}
        onLocationChange={(next) => {
          places.push(next)
          setLocation(next)
        }}
        createTask={async ({ id }) => {
          tasked.push(id)
          return { ref: 'task-1', href: '#task-1', title: 'A task' }
        }}
      />
    )
  }
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  mounted = { root, node }
  act(() => root.render(<Host />))
  return { source, todo, places }
}

/** A finger on a list row, dragged `by` px sideways and lifted. */
async function swipe(id: string, by: number): Promise<void> {
  const button = await until(() => find(row(id)))
  const target = button.closest<HTMLElement>('[data-slot="mail-row"]')
  if (target === null) throw new Error('the row is not a mail row')
  // happy-dom lays nothing out, and a swipe is measured against the row's width.
  target.getBoundingClientRect = () => ({ width: PHONE_PX }) as DOMRect
  const touch = async (type: string, x: number): Promise<void> => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'touches', { value: [{ clientX: x, clientY: 0 }] })
    await act(async () => void target.dispatchEvent(event))
  }
  await touch('touchstart', 200)
  await touch('touchmove', 200 + by)
  await touch('touchend', 200 + by)
}

describe('the mail page on a phone', () => {
  test('a swipe toward the end of a row is Done', async () => {
    const { source, todo } = await open()
    const first = todo[0]!
    await swipe(first.id, 250)
    await until(() => find(row(first.id)) === undefined)
    expect((await source.conversation(first.id)).row.state).toBe('done')
  })

  test('a swipe toward the start of a row opens the snooze menu', async () => {
    const { source, todo } = await open()
    const first = todo[0]!
    await swipe(first.id, -250)
    await click('button', 'Tomorrow 08:00')
    await until(() => find(row(first.id)) === undefined)
    expect((await source.conversation(first.id)).row.state).toBe('snoozed')
  })

  test('the open mail takes the page, and its back link "Mail" clears the conversation', async () => {
    const { places } = await open((todo) => todo[0]!.id)
    await until(() => find(MAIL))
    expect(find(BOXES)).toBeUndefined()
    await click('[data-split-back]', 'Mail')
    await until(() => find(BOXES))
    expect(places.at(-1)?.conversation).toBeUndefined()
  })

  for (const navigation of ['tabs', 'host'] as const) {
    test(`with navigation ${navigation} one menu lists the nine boxes and opens Sent`, async () => {
      const { places, todo } = await open(undefined, navigation)
      await until(() => find(row(todo[0]!.id)))
      expect(find('[role="tab"]')).toBeUndefined()
      expect(find(BOXES)?.textContent).toBe('Inbox')
      await click(BOXES)
      const boxes = await until(() => {
        const items = [...document.querySelectorAll('[role="menuitemradio"]')]
        return items.length > 0 && items
      })
      expect(boxes.map((box) => box.querySelector('span')?.textContent)).toEqual(
        MAILBOXES.map((box) => box.label),
      )
      expect(boxes).toHaveLength(9)
      expect(boxes[0]?.textContent).toBe(`Inbox${todo.length}`)
      await click('[role="menuitemradio"]', 'Sent')
      expect(places.at(-1)?.tab).toBe('sent')
      await until(() => find(BOXES)?.textContent === 'Sent')
    })
  }

  test('Task is in More, with no button of its own', async () => {
    const { todo } = await open((rows) => rows[0]!.id)
    await until(() => find(MAIL))
    expect(find(`${MAIL} button`, 'Task')).toBeUndefined()
    await click(`${MAIL} button[aria-label="More"]`)
    await click('[role="menuitem"]', 'Task')
    await until(() => tasked.includes(todo[0]!.id))
  })

  test('the context opens from More as a sheet', async () => {
    await open((todo) => todo[0]!.id)
    await until(() => find(MAIL))
    expect(find(`${MAIL} button`, 'Context')).toBeUndefined()
    await click(`${MAIL} button[aria-label="More"]`)
    await click('[role="menuitem"]', 'Context')
    await until(() => find(`${SHEET} [data-slot="context-column"]`))
  })

  test('the reply is written in a sheet, never under the thread', async () => {
    await open((todo) => todo[0]!.id)
    await until(() => find(MAIL))
    expect(find('[data-slot="composer"]')).toBeUndefined()
    await click(`${MAIL} button`, 'Reply')
    await until(() => find(`${SHEET} [data-slot="composer"]`))
  })

  test('a queued reply turns the sheet into its card', async () => {
    await open((todo) => todo[0]!.id)
    await until(() => find(MAIL))
    await click(`${MAIL} button`, 'Reply')
    const box = await until(() => find(`${SHEET} .ProseMirror`))
    const { commands } = (
      box as unknown as { editor: { commands: { insertContent: (text: string) => void } } }
    ).editor
    await act(async () => commands.insertContent('See you there'))
    await click(`${SHEET} button`, 'Send')
    await until(() => find(`${SHEET} [data-slot="sent-card"]`))
    expect(find(`${SHEET} [data-slot="composer"]`)).toBeUndefined()
  })

  test('Write opens a new mail in a sheet over the list', async () => {
    const { todo } = await open()
    await until(() => find(row(todo[0]!.id)))
    await click('button', 'Write')
    await until(() => find(`${SHEET} [data-slot="composer"]`))
    expect(find(row(todo[0]!.id))).toBeDefined()
  })
})
