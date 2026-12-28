import { restoreDom } from '../setup/dom.ts'

import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'

import { createMemorySource } from '../../src/core/index.ts'
import type { MailSource } from '../../src/core/index.ts'
import { Composer } from '../../src/react/index.ts'
import { seedMail } from '../../src/seed/index.ts'

let roots: { root: Root; node: HTMLElement }[] = []

afterEach(() => {
  for (const { root, node } of roots) {
    act(() => root.unmount())
    node.remove()
  }
  roots = []
})

afterAll(async () => {
  // Tiptap destroys an unmounted editor one tick later, while the window must still be there.
  await new Promise((done) => setTimeout(done, 50))
  restoreDom()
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

/**
 * Types into a field. happy-dom hands the native `input` event to the mount node but not to React's change handler,
 * so the handler is called with the event a browser sends, and the field holds the typed value first. The list reads
 * the native event, which names its field and how the text came (`inputType`).
 */
async function type(label: string, text: string): Promise<void> {
  const input = field(label)
  const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  await act(async () => {
    input.focus()
    value?.set?.call(input, text)
    const name = Object.keys(input).find((key) => key.startsWith('__reactProps')) ?? ''
    const props = (input as unknown as Record<string, { onChange?: (event: unknown) => void }>)[
      name
    ]
    props?.onChange?.({
      currentTarget: input,
      target: input,
      nativeEvent: { type: 'input', inputType: 'insertText', target: input },
    })
  })
}

/** A new mail whose every contact search lists one person, whatever was typed. */
async function open() {
  const memory = createMemorySource({ data: seedMail({ now: new Date() }) })
  const sends: string[] = []
  const source: MailSource = {
    ...memory,
    contacts: async () => [{ name: 'Ansel Brook', address: 'ansel.brook@example.com' }],
    send: (id, version, key) => {
      sends.push(key)
      return memory.send(id, version, key)
    },
  }
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  roots.push({ root, node })
  act(() => root.render(<Composer source={source} mode="new" onClose={() => {}} />))
  await until(() => document.querySelector('input[aria-label="To"]'))
  return { sends }
}

const field = (label: string): HTMLInputElement =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) as HTMLInputElement

async function key(label: string, name: string): Promise<void> {
  await act(async () => {
    field(label).dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
    )
  })
}

async function paste(label: string, text: string): Promise<void> {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } })
  await act(async () => {
    field(label).focus()
    field(label).dispatchEvent(event)
  })
}

const chips = (): string[] =>
  [...document.querySelectorAll('[data-slot="combobox-chip"]')].map(
    (chip) => chip.textContent ?? '',
  )

const suggestion = (): Promise<Element> =>
  until(() => document.querySelector('[data-name="option-row"]'))

const send = async (): Promise<void> => {
  await act(async () => {
    const button = [...document.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Send',
    )
    button?.click()
  })
  await pause(50)
}

describe('a recipient field', () => {
  test('two pasted addresses are two chips, and what is none stays as text', async () => {
    await open()
    await paste('To', 'a@example.com, b@example.com')
    expect(chips()).toEqual(['a@example.com', 'b@example.com'])
    await paste('Cc', '"Doe, John" <j@example.com>;\nnonsense\nRoe, Jane <r@example.com>')
    expect(chips()).toHaveLength(4)
    expect(field('Cc').value).toBe('nonsense')
  })

  test('a typed comma ends an address and keeps the rest', async () => {
    await open()
    await type('To', 'a@example.com,')
    expect(chips()).toEqual(['a@example.com'])
    expect(field('To').value).toBe('')
    await type('To', 'Doe,')
    expect(field('To').value).toBe('Doe,')
  })

  test('Enter and Tab take a typed address, whatever is suggested', async () => {
    await open()
    await type('To', 'ok@example.com')
    await suggestion()
    await key('To', 'Enter')
    expect(chips()).toEqual(['ok@example.com'])
    await type('Cc', 'two@example.com')
    await suggestion()
    await key('Cc', 'Tab')
    expect(chips()).toEqual(['ok@example.com', 'two@example.com'])
  })

  test('Enter takes the suggestion an arrow key highlighted, not the typed text', async () => {
    await open()
    await type('To', 'an')
    await suggestion()
    await key('To', 'ArrowDown')
    await key('To', 'Enter')
    await until(() => chips().length === 1)
    expect(chips()).toEqual(['Ansel Brook'])
    expect(field('To').value).toBe('')
  })

  test('a clicked suggestion stands for the text that searched for it', async () => {
    await open()
    await type('To', 'nonsense; an')
    const row = await suggestion()
    await act(async () => (row as HTMLElement).click())
    await until(() => chips().length === 1)
    expect(chips()).toEqual(['Ansel Brook'])
    expect(field('To').value).toBe('nonsense')
  })

  test('text that is no address stops every send until it is removed', async () => {
    const { sends } = await open()
    await paste('To', 'a@example.com; b@example.com')
    await type('Cc', 'nonsense')
    for (let i = 0; i < 2; i += 1) {
      await send()
      expect(document.body.textContent).toContain('Not an address: nonsense')
      expect(field('Cc').value).toBe('nonsense')
    }
    expect(sends).toHaveLength(0)
    await type('Cc', '')
    await send()
    await until(() => sends.length === 1)
  })

  test('Escape keeps the chips and the text', async () => {
    await open()
    await paste('To', 'a@example.com; b@example.com')
    await type('To', 'an')
    await suggestion()
    await key('To', 'Escape')
    await key('To', 'Escape')
    await pause(50)
    expect(chips()).toEqual(['a@example.com', 'b@example.com'])
    expect(field('To').value).toBe('an')
  })
})
