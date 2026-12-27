import { restoreDom } from '../setup/dom.ts'

import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'

import { createMemorySource } from '../../src/core/index.ts'
import type { MailData, MailSource } from '../../src/core/index.ts'
import { MailPage } from '../../src/react/index.ts'
import type { MailLocation, MailPageProps } from '../../src/react/index.ts'
import { seedMail } from '../../src/seed/index.ts'

const NOW = new Date('2026-05-20T12:00:00.000Z')
const seeded = (): MailData => seedMail({ now: NOW, conversations: 200 })

afterAll(async () => {
  // Tiptap destroys an unmounted editor one tick later, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  restoreDom()
})

let roots: { root: Root; node: HTMLElement }[] = []

afterEach(() => {
  for (const { root, node } of roots) {
    act(() => root.unmount())
    node.remove()
  }
  roots = []
})

function render(element: ReactElement): void {
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  act(() => root.render(element))
  roots.push({ root, node })
}

const mount = (source: MailSource, props: Partial<MailPageProps> = {}): void =>
  render(<MailPage source={source} location={{ tab: 'reading' }} now={NOW} {...props} />)

const pause = (ms: number): Promise<void> => act(() => new Promise((done) => setTimeout(done, ms)))

async function until<T>(read: () => T | null | undefined | false): Promise<T> {
  for (let i = 0; i < 500; i += 1) {
    const found = read()
    if (found) return found
    await pause(10)
  }
  throw new Error(`never came: ${document.body.textContent}`)
}

const all = <T extends Element>(selector: string): T[] => [
  ...document.querySelectorAll<T>(selector),
]

const buttonNamed = (label: string): HTMLButtonElement | undefined =>
  all<HTMLButtonElement>('button:not([role="tab"])').find(
    (button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === label,
  )

const press = async (label: string): Promise<void> => {
  const button = await until(() => buttonNamed(label))
  await act(async () => button.click())
}

/** A switch of the sheet is no button element. */
const toggle = async (name: string): Promise<void> => {
  const found = await until(() =>
    document.querySelector<HTMLElement>(`[role="switch"][aria-label="${name}"]`),
  )
  await act(async () => found.click())
}

const rowIds = (): string[] =>
  all('[data-mail-open]').map((row) => row.getAttribute('data-mail-open') ?? '')

/** The ids the source files under the newsletters to read, as far as the first page goes. */
const listed = async (source: MailSource): Promise<string[]> =>
  (await source.list({ lane: 'reading' })).items.map((row) => row.id)

describe('the Reading tab', () => {
  test('follow and unfollow in the sheet change the tab', async () => {
    const data = seeded()
    const source = createMemorySource({ data })
    const lists = await source.lists.get()
    const followed = lists.filter((list) => list.followed)
    mount(source)
    await until(() => rowIds().length > 0)

    await press('Lists')
    await until(() => document.body.textContent?.includes('Newsletters you receive'))
    const names = await until(() => {
      const switches = all('[role="switch"]')
      return switches.length === lists.length && switches.map((s) => s.getAttribute('aria-label'))
    })
    // Followed first, then by how much they send.
    const ranked = lists.toSorted(
      (a, b) => Number(b.followed) - Number(a.followed) || b.count30d - a.count30d,
    )
    expect(names).toEqual(ranked.map((list) => list.name))

    for (const list of followed) await toggle(list.name)
    await until(() => rowIds().length === 0)
    expect(await listed(source)).toEqual([])
    await until(() => document.body.textContent?.includes('Pick the newsletters you want to read.'))
    expect(buttonNamed('Lists')).toBeDefined()

    const [first] = followed
    await toggle(first!.name)
    await until(() => rowIds().length > 0)
    const back = await listed(source)
    expect(rowIds().every((id) => back.includes(id))).toBe(true)
    expect((await source.lists.get()).filter((list) => list.followed).map((l) => l.id)).toEqual([
      first!.id,
    ])
  })

  test('the other tabs keep their own empty words after a visit with nothing followed', async () => {
    const data = seeded()
    data.conversations = []
    for (const list of data.lists) {
      list.followed = false
      list.conversationIds = []
    }
    const source = createMemorySource({ data })
    function Host() {
      const [location, setLocation] = useState<MailLocation>({ tab: 'reading' })
      return (
        <MailPage source={source} location={location} onLocationChange={setLocation} now={NOW} />
      )
    }
    render(<Host />)
    await until(() => document.body.textContent?.includes('Pick the newsletters you want to read.'))
    const inbox = await until(() =>
      all<HTMLButtonElement>('[role="tab"]').find((tab) => tab.textContent?.startsWith('Inbox')),
    )
    await act(async () => inbox.click())
    await until(() => document.body.textContent?.includes('Nothing to do.'))
  })

  test('opening a mail marks it read and offers no Done, reply or context', async () => {
    const source = createMemorySource({ data: seeded() })
    const unread = (await source.list({ lane: 'reading' })).items.find((row) => row.unread)!
    mount(source, { location: { tab: 'reading', conversation: unread.id }, createTask: task })

    await until(() => document.querySelector('[data-slot="conversation-view"]'))
    for (let i = 0; i < 500 && (await source.conversation(unread.id)).row.unread; i += 1) {
      await pause(10)
    }
    expect((await source.conversation(unread.id)).row.unread).toBe(false)

    const view = document.querySelector('[data-slot="conversation-view"]')!
    const offered = [...view.querySelectorAll('button')].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent?.trim(),
    )
    for (const label of ['Done', 'Reply', 'Reply options', 'Task', 'Context']) {
      expect(offered).not.toContain(label)
    }
    expect(offered).toContain('More')
    expect(document.querySelector('[role="textbox"]')).toBeNull()
    expect(document.querySelector('[aria-label="Context"]')).toBeNull()
  })
})

const task: NonNullable<MailPageProps['createTask']> = async () => ({
  ref: 'task-1',
  href: '#task-1',
  title: 'Task',
})
