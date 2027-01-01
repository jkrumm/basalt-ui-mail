import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import type { ReactElement } from 'react'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'

import { MailError, createMemorySource } from '../../src/core/index.ts'
import type { MailSource } from '../../src/core/index.ts'
import { Composer } from '../../src/react/index.ts'
import type { ComposerProps } from '../../src/react/index.ts'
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
  innerWidth: 1280,
  innerHeight: 800,
  IS_REACT_ACT_ENVIRONMENT: true,
}
const previous = new Map<string, PropertyDescriptor | undefined>()

beforeAll(() => {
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

// Undo is on the card that stands where the composer was.
const undo = async (): Promise<void> => {
  const button = await until(() =>
    [...document.querySelectorAll('button')].find((node) => textOf(node).startsWith('Undo ·')),
  )
  await act(async () => button.click())
}

type EditorHandle = { commands: { insertContent: (text: string) => void }; getText: () => string }

async function editor(): Promise<EditorHandle> {
  const box = await until(() => document.querySelector('.ProseMirror'))
  return (box as unknown as { editor: EditorHandle }).editor
}

async function type(text: string): Promise<void> {
  const handle = await editor()
  await act(async () => handle.commands.insertContent(text))
}

type Call = { key: string; version: number }

/** The memory source with a movable clock, a lock, and every send written down. */
async function setup(over: (source: MailSource) => Partial<MailSource> = () => ({})) {
  let ahead = 0
  let unlocked = true
  const memory = createMemorySource({
    // These count the drafts they make themselves.
    data: { ...seedMail({ now: new Date() }), drafts: [] },
    now: () => Date.now() + ahead,
    session: () => unlocked,
  })
  const page = await memory.list({ lane: 'people', limit: 20 })
  const found = await Promise.all(page.items.map((row) => memory.conversation(row.id)))
  const conversation = found.find(
    (item) => item.draftId === null && item.messages.some((message) => !message.outgoing),
  )
  if (conversation === undefined) throw new Error('the seed holds no conversation to answer')
  const sends: Call[] = []
  const changed = over(memory)
  const source: MailSource = {
    ...memory,
    ...changed,
    send: (id, version, key) => {
      sends.push({ key, version })
      return (changed.send ?? memory.send)(id, version, key)
    },
  }
  return {
    source,
    memory,
    conversation,
    sends,
    lock: (locked: boolean) => (unlocked = !locked),
    pass: (ms: number) => (ahead += ms),
  }
}

type HostProps = Omit<ComposerProps, 'onClose' | 'onOpenDraft'>

/** What a host does: unmounts the composer once it closes, and mounts one again for a draft asked for. */
function Host(props: HostProps): ReactElement {
  const [shown, setShown] = useState<{ draftId?: string | undefined } | null>({})
  return (
    <>
      {shown !== null && (
        <Composer
          {...props}
          draftId={shown.draftId ?? props.draftId}
          onClose={() => setShown(null)}
          onOpenDraft={(item) => setShown({ draftId: item.draftId })}
        />
      )}
      <ToastHost />
    </>
  )
}

const open = (props: HostProps): HTMLElement => mount(<Host {...props} />)

const gone = () => until(() => document.querySelector('[data-slot="composer"]') === null)

const statuses = async (source: MailSource): Promise<string[]> =>
  (await source.outbox()).map((item) => item.status)

describe('the composer', () => {
  test('saves the draft a second after the last change, and keeps it one draft', async () => {
    const { source, conversation } = await setup()
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    expect(await source.draft.list()).toHaveLength(0)
    await pause(1100)
    await type(' again')
    await pause(1100)
    const drafts = await source.draft.list()
    expect(drafts).toHaveLength(1)
    expect(drafts[0]?.text).toBe('Hello again')
    expect(drafts[0]?.html).toBe('<p>Hello again</p>')
    expect(drafts[0]?.to).toHaveLength(1)
  })

  test('the formatting bar is one tab stop, and the arrow keys move between its marks', async () => {
    const { source, conversation } = await setup()
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    const bold = await until(() => buttonNamed('Bold'))
    const italic = await until(() => buttonNamed('Italic'))
    const bar = await until(() => document.querySelector<HTMLElement>('[role="toolbar"]'))
    const tabStops = [...bar.querySelectorAll<HTMLButtonElement>('button')].filter(
      (button) => button.tabIndex === 0,
    )
    expect(tabStops).toHaveLength(1)
    const press = (key: string): Promise<void> =>
      act(async () => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      })
    await act(async () => bold.focus())
    await press('ArrowRight')
    expect(document.activeElement).toBe(italic)
    await press('ArrowLeft')
    expect(document.activeElement).toBe(bold)
  })

  test('the collapsed reply names Cc and Bcc beside To', async () => {
    const { source, conversation } = await setup()
    const saved = await source.draft.save({
      accountId: conversation.row.accountId,
      conversationId: conversation.row.id,
      mode: 'replyAll',
      to: [{ name: 'Anna Berg', address: 'anna@example.com' }],
      cc: [{ name: null, address: 'desk@example.org' }],
      bcc: [{ name: 'Ben Ode', address: 'ben@example.org' }],
      subject: 'Re: Lease',
      text: 'Hello',
      html: null,
      attachments: [],
    })
    open({ source, mode: 'replyAll', conversation, draftId: saved.id })
    const line = 'To Anna Berg · Cc desk@example.org · Bcc Ben Ode'
    await until(() => buttonNamed(line))
    await until(() => document.querySelector('.ProseMirror')?.getAttribute('aria-label') === line)
  })

  test('two presses of Send send once', async () => {
    const { source, conversation, sends } = await setup()
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    const send = await until(() => buttonNamed('Send'))
    await act(async () => {
      send.click()
      send.click()
    })
    await gone()
    await until(() => document.body.textContent?.includes('Sending to'))
    expect(sends).toHaveLength(1)
    expect(await statuses(source)).toEqual(['queued'])
  })

  test('Undo sends nothing and reopens the draft', async () => {
    const { source, conversation, pass } = await setup()
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await press('Send')
    await gone()
    await undo()
    await until(() => buttonNamed('Send'))
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'Hello')
    pass(60_000)
    expect(await statuses(source)).toEqual(['cancelled'])
  })

  test('the card goes from Sending with Undo to Sent, and no toast speaks', async () => {
    const toasts: string[] = []
    const offs = (['info', 'success'] as const).map((tone) =>
      notify.onShow(tone, (payload) => toasts.push(payload.message)),
    )
    const { source, conversation, pass } = await setup()
    // Sends of earlier tests still speak, so this one goes to a name of its own.
    const draft = await source.draft.save({
      mode: 'reply',
      accountId: conversation.row.accountId,
      conversationId: conversation.row.id,
      to: [{ name: 'Quirin', address: 'quirin@example.com' }],
      cc: [],
      bcc: [],
      subject: 'Re',
      text: '',
      html: null,
      attachments: [],
    })
    open({ source, mode: 'reply', conversation: { ...conversation, draftId: draft.id } })
    await type('Hello')
    await press('Send')
    const card = await until(() => document.querySelector('[data-slot="sent-card"]'))
    expect(textOf(card)).toContain('Sending to')
    expect(textOf(card)).toContain('Undo ·')
    expect(document.body.textContent).not.toContain('Hello')
    pass(60_000)
    // The card learns of it once the undo time, told by the real clock, is over.
    for (let i = 0; i < 200 && !textOf(card).includes('Sent to'); i += 1) await pause(100)
    expect(textOf(card)).toContain('Sent to')
    expect(buttonNamed('Back to list')).toBeDefined()
    // A composer on its own has nowhere to show the sent mail.
    expect(buttonNamed('View in Sent')).toBeUndefined()
    for (const off of offs) off()
    expect(toasts.filter((message) => message.includes('Quirin'))).toEqual([])
    await press('Back to list')
    await until(() => document.querySelector('[data-slot="sent-card"]') === null)
  }, 30_000)

  test('a send after Undo takes a new key and sends once', async () => {
    const { source, conversation, sends, pass } = await setup()
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await press('Send')
    await gone()
    await undo()
    await press('Send')
    await until(() => sends.length === 2)
    expect(sends[0]?.key).not.toBe(sends[1]?.key)
    pass(60_000)
    expect(await statuses(source)).toEqual(['cancelled', 'sent'])
  })

  test('an unlock repeats the send with the same key', async () => {
    const { source, conversation, sends, lock } = await setup()
    lock(true)
    const unlock = async (): Promise<boolean> => {
      lock(false)
      return true
    }
    open({ source, mode: 'reply', conversation, unlock })
    await type('Hello')
    await press('Send')
    await until(() => sends.length === 2)
    expect(sends[0]).toEqual(sends[1]!)
    expect(await statuses(source)).toEqual(['queued'])
  })

  test('without an unlock the draft stays and says so', async () => {
    const { source, conversation, lock } = await setup()
    lock(true)
    open({ source, mode: 'reply', conversation, unlock: async () => false })
    await type('Hello')
    await press('Send')
    await until(() => document.body.textContent?.includes('Unlock to send'))
    expect(await source.draft.list()).toHaveLength(1)
    expect(await statuses(source)).toEqual([])
  })

  test('a locked draft says so, unlocks once and is read again', async () => {
    let locked = true
    let asked = 0
    const { source, conversation } = await setup((memory) => ({
      draft: {
        ...memory.draft,
        get: async (id) => {
          if (locked) throw new MailError('session-required', 'unlock to read')
          return memory.draft.get(id)
        },
      },
    }))
    const held = await source.draft.save({
      mode: 'reply',
      accountId: conversation.row.accountId,
      conversationId: conversation.row.id,
      to: [{ address: 'a@example.com' }],
      cc: [],
      bcc: [],
      subject: 'Re',
      text: 'Kept words',
      html: null,
      attachments: [],
    })
    const unlock = async (): Promise<boolean> => {
      asked += 1
      locked = false
      return true
    }
    open({ source, mode: 'reply', conversation: { ...conversation, draftId: held.id }, unlock })
    await until(() => document.body.textContent?.includes('The draft is locked'))
    await press('Unlock')
    expect((await editor()).getText()).toBe('Kept words')
    expect(asked).toBe(1)
  })

  test('a lost answer is looked up, not sent again', async () => {
    const { source, conversation, sends } = await setup((memory) => ({
      send: async (id, version, key) => {
        await memory.send(id, version, key)
        throw new MailError('unavailable', 'the answer was lost')
      },
    }))
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await press('Send')
    await until(() => document.body.textContent?.includes('goes out once'))
    await press('Send')
    await until(() => document.body.textContent?.includes('Sending'))
    expect(sends).toHaveLength(1)
    expect(await statuses(source)).toEqual(['queued'])
  })

  test('an edit after a lost answer is not passed off as sent', async () => {
    const warnings: string[] = []
    const off = notify.onShow('warning', (payload) => warnings.push(payload.message))
    const { source, conversation, sends } = await setup((memory) => ({
      send: async (id, version, key) => {
        await memory.send(id, version, key)
        throw new MailError('unavailable', 'the answer was lost')
      },
    }))
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await press('Send')
    await until(() => document.body.textContent?.includes('goes out once'))
    await type(' and more')
    await press('Send')
    await until(() => document.body.textContent?.includes('Sending'))
    await until(() => warnings.includes('Your edit is not in this mail. It is kept in Drafts'))
    off()
    expect(sends).toHaveLength(1)
    // The mail holds the text as it was sent; the edit is a draft of its own.
    expect((await source.draft.list()).map((draft) => draft.text)).toEqual(['Hello and more'])
    await undo()
    await until(() => document.querySelector('.ProseMirror')?.textContent === 'Hello')
  })

  test('an older sent mail does not stand for a send that never arrived', async () => {
    let requests = 0
    let held = ''
    const { source, conversation, sends } = await setup((memory) => ({
      send: async (id, version, key) => {
        requests += 1
        if (requests > 1) return memory.send(id, version, key)
        throw new MailError('unavailable', 'the request was lost')
      },
      // The draft was sent once before, and kept: the outbox still lists that send.
      outbox: async () => [
        {
          id: 'older',
          status: 'sent',
          sendAt: new Date(Date.now() - 60_000).toISOString(),
          to: [],
          subject: '',
          draftId: held,
          undo: 'older',
        },
        ...(await memory.outbox()),
      ],
    }))
    const draft = await source.draft.save({
      mode: 'reply',
      accountId: conversation.row.accountId,
      conversationId: conversation.row.id,
      to: [{ name: null, address: 'a@example.com' }],
      cc: [],
      bcc: [],
      subject: 'Re',
      text: 'As sent before',
      html: null,
      attachments: [],
    })
    held = draft.id
    open({ source, mode: 'reply', conversation: { ...conversation, draftId: draft.id } })
    await type(' and more')
    await press('Send')
    await until(() => document.body.textContent?.includes('goes out once'))
    await press('Send')
    await until(() => document.body.textContent?.includes('Sending'))
    expect(requests).toBe(2)
    expect(sends).toHaveLength(2)
    expect(await statuses(source)).toEqual(['sent', 'queued'])
  })

  test('an unconfirmed send offers no resend', async () => {
    const { source, conversation } = await setup((memory) => ({
      send: async (id, version, key) => ({
        ...(await memory.send(id, version, key)),
        status: 'unconfirmed',
      }),
    }))
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await press('Send')
    await until(() => document.body.textContent?.includes('Not confirmed'))
    expect(buttonNamed('Send')).toBeUndefined()
    expect(document.querySelector('.ProseMirror')).toBeNull()
  })

  const modEnter = async (): Promise<void> => {
    const box = await until(() => document.querySelector('.ProseMirror'))
    await act(async () => {
      box.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
      )
    })
  }

  test('Mod+Enter sends what was typed, and nothing from an untouched box', async () => {
    const { source, conversation, sends } = await setup()
    open({ source, mode: 'reply', conversation })
    await editor()
    await modEnter()
    await pause(100)
    expect(sends).toHaveLength(0)
    await type('Hello')
    await modEnter()
    await until(() => sends.length === 1)
  })

  const enter = async (label: string, text: string): Promise<HTMLInputElement> => {
    const input = await until(() =>
      document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`),
    )
    const value = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')
    // happy-dom hands the native `input` event to no React change handler: it is called as a browser would.
    const name = Object.keys(input).find((key) => key.startsWith('__reactProps')) ?? ''
    const props = (input as unknown as Record<string, { onChange?: (event: unknown) => void }>)[
      name
    ]
    await act(async () => {
      input.focus()
      value?.set?.call(input, text)
      props?.onChange?.({
        currentTarget: input,
        target: input,
        nativeEvent: { type: 'input', inputType: 'insertText', target: input },
      })
    })
    return input
  }

  test('Mod+Enter takes an address still being typed, and refuses text that is none', async () => {
    const { source, conversation, sends } = await setup()
    open({ source, mode: 'forward', conversation })
    await type('Hello')
    await enter('To', 'John')
    await modEnter()
    await until(() => document.body.textContent?.includes('Not an address: John'))
    expect(sends).toHaveLength(0)
    await enter('To', 'carol@example.com')
    await modEnter()
    await until(() => sends.length === 1)
    expect((await source.outbox())[0]?.to).toEqual([{ name: null, address: 'carol@example.com' }])
  })

  test('a failed discard keeps the unsaved text to be saved', async () => {
    const { source, conversation } = await setup((memory) => ({
      draft: {
        ...memory.draft,
        discard: async () => {
          throw new MailError('unavailable', 'no answer')
        },
      },
    }))
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await pause(1100)
    await type(' again')
    await press('Discard draft')
    await until(() => document.body.textContent?.includes('Draft not discarded'))
    await pause(100)
    expect((await source.draft.list())[0]?.text).toBe('Hello again')
  })

  test('a send behind a failing upload does not leave', async () => {
    const { source, conversation, sends } = await setup((memory) => ({
      attachment: {
        ...memory.attachment,
        add: async () => {
          await new Promise((done) => setTimeout(done, 200))
          throw new MailError('unavailable', 'no answer')
        },
      },
    }))
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await press('Attach files')
    const input = await until(() => document.querySelector<HTMLInputElement>('input[type="file"]'))
    const file = new win.File(['x'], 'a.txt', { type: 'text/plain' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })))
    await press('Send')
    await pause(400)
    expect(sends).toHaveLength(0)
    expect(textOf(document.body)).toContain('Attachment not added')
  })

  test('a suggestion fills the box and never sends', async () => {
    const { source, conversation, sends } = await setup()
    open({ source, mode: 'reply', conversation })
    await editor()
    await press('Draft')
    const { text } = await source.suggest(conversation.row.id)
    await until(() => document.querySelector('.ProseMirror')?.textContent === text)
    await pause(1100)
    expect(sends).toHaveLength(0)
    expect(await statuses(source)).toEqual([])
    expect(buttonNamed('Draft')).toBeUndefined()
  })

  test('a save for a draft the source has deleted is saved as new, and Send queues that once', async () => {
    let vanish = false
    const { source, conversation, sends } = await setup((memory) => ({
      draft: {
        ...memory.draft,
        save: async (draft) => {
          if (!vanish || draft.id === undefined) return memory.draft.save(draft)
          vanish = false
          await memory.draft.discard(draft.id)
          throw new MailError('conflict', 'changed elsewhere')
        },
      },
    }))
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await pause(1100)
    const [first] = await source.draft.list()
    vanish = true
    await type(' again')
    await pause(1100)
    await press('Send')
    await until(() => sends.length === 1)
    const outbox = await source.outbox()
    expect(outbox).toHaveLength(1)
    expect(await statuses(source)).toEqual(['queued'])
    expect(outbox[0]?.draftId).not.toBe(first?.id)
    expect((await source.draft.get(outbox[0]?.draftId ?? '')).text).toBe('Hello again')
  })

  test('a save that answers another account changes From', async () => {
    const { source } = await setup((memory) => ({
      draft: {
        ...memory.draft,
        save: (draft) => memory.draft.save({ ...draft, accountId: 'home' }),
      },
    }))
    open({ source, mode: 'new' })
    await type('Hello')
    await pause(1100)
    await until(() => document.body.textContent?.includes('from robin@example.net'))
    expect((await source.draft.list())[0]?.accountId).toBe('home')
  })

  test('a new mail starts from the account the source marks', async () => {
    const { source } = await setup()
    open({ source, mode: 'new' })
    await type('Hello')
    await pause(1100)
    await until(() => document.body.textContent?.includes('from robin@example.net'))
    expect((await source.draft.list())[0]?.accountId).toBe('home')
  })

  test('without a mark a new mail starts from the first account', async () => {
    const { source } = await setup((memory) => ({
      accounts: async () =>
        (await memory.accounts()).map((account) => ({ ...account, writeFrom: false })),
    }))
    open({ source, mode: 'new' })
    await type('Hello')
    await pause(1100)
    await until(() => document.body.textContent?.includes('from robin@example.com'))
    expect((await source.draft.list())[0]?.accountId).toBe('work')
  })

  test('a reply keeps the account of its conversation, marked or not', async () => {
    const { source, conversation } = await setup()
    const onClub = { ...conversation, row: { ...conversation.row, accountId: 'club' } }
    open({ source, mode: 'reply', conversation: onClub })
    await type('Hello')
    await pause(1100)
    await until(() => document.body.textContent?.includes('from robin@example.org'))
    expect((await source.draft.list())[0]?.accountId).toBe('club')
  })

  test('a send for a draft the source has deleted saves it as new, and queues it once', async () => {
    const { source, memory, conversation, sends } = await setup()
    open({ source, mode: 'reply', conversation })
    await type('Hello')
    await pause(1100)
    const [held] = await source.draft.list()
    await memory.draft.discard(held?.id ?? '')
    await press('Send')
    await until(() => sends.length === 2)
    const outbox = await source.outbox()
    expect(await statuses(source)).toEqual(['queued'])
    expect(outbox[0]?.draftId).not.toBe(held?.id)
    expect((await source.draft.get(outbox[0]?.draftId ?? '')).text).toBe('Hello')
  })
})
