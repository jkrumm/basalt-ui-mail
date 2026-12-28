import { describe, expect, test } from 'bun:test'
import { createMemorySource, mailActionsConformance } from '../../src/core/index.ts'
import type { DeliveredMessage, MailData } from '../../src/core/index.ts'

const cases = mailActionsConformance((data) => {
  let offset = 0
  return {
    source: createMemorySource({ data, now: () => Date.now() + offset }),
    advance: (ms) => {
      offset += ms
    },
  }
})

for (const c of cases) test(c.name, c.run)

const EMPTY: MailData = {
  accounts: [{ id: 'work', address: 'robin@example.com', health: 'ok', syncedAt: null }],
  conversations: [],
  senders: [],
  lists: [],
}

function mail(id: string, change: Partial<DeliveredMessage> = {}): DeliveredMessage {
  return {
    id,
    conversationId: 'thread',
    accountId: 'work',
    subject: 'Berth',
    from: { name: 'Kim Harbour', address: 'kim@example.org' },
    to: [{ name: null, address: 'robin@example.com' }],
    cc: [],
    at: '2026-03-01T08:00:00.000Z',
    text: 'The berth is free.',
    html: null,
    blockedImages: 0,
    outgoing: false,
    quoted: [],
    attachments: [],
    ...change,
  }
}

const TRIAGE = { lane: 'people', state: 'new' } as const

test('session-required: a locked source sends nothing', async () => {
  const source = createMemorySource({ data: EMPTY, session: () => false })
  const draft = await source.draft.save({
    accountId: 'work',
    conversationId: null,
    mode: 'new',
    to: [{ name: null, address: 'kim@example.org' }],
    cc: [],
    bcc: [],
    subject: 'Berth',
    text: 'Is it free?',
    html: null,
    attachments: [],
  })

  expect(source.send(draft.id, draft.version, 'k')).rejects.toMatchObject({
    code: 'session-required',
  })
  expect(await source.outbox()).toEqual([])
})

describe('a send that does not end as sent', () => {
  for (const outcome of ['failed', 'unconfirmed'] as const) {
    test(`${outcome}: the draft stays and no message is added`, async () => {
      let time = 0
      const source = createMemorySource({ data: EMPTY, now: () => time, outcome })
      source.deliver(mail('1'), TRIAGE)
      const draft = await source.draft.save({
        accountId: 'work',
        conversationId: 'thread',
        mode: 'reply',
        to: [{ name: null, address: 'kim@example.org' }],
        cc: [],
        bcc: [],
        subject: 'Berth',
        text: 'It is.',
        html: null,
        attachments: [],
      })
      await source.send(draft.id, draft.version, 'k')
      time = 60_000

      expect((await source.outbox()).map((item) => item.status)).toEqual([outcome])
      expect(await source.draft.get(draft.id)).toEqual(draft)
      const { messages } = await source.conversation('thread')
      expect(messages).toHaveLength(1)
    })
  }
})

describe('an undo leaves what a later write decided', () => {
  const later = {
    'a verdict': (source: ReturnType<typeof createMemorySource>) =>
      source.classify(['thread'], { lane: 'records' }, 'verdict'),
    'an arriving mail': async (source: ReturnType<typeof createMemorySource>) =>
      source.deliver(mail('2'), { lane: 'records', state: null }),
  }
  for (const [name, write] of Object.entries(later)) {
    test(name, async () => {
      const source = createMemorySource({ data: EMPTY })
      source.deliver(mail('1'), TRIAGE)
      const { undo } = await source.act(['thread'], { type: 'archive' }, 'k')
      await write(source)
      const decided = (await source.conversation('thread')).row
      await source.undo(undo)

      expect((await source.conversation('thread')).row).toEqual(decided)
    })
  }

  test('and acts undone newest first all come back', async () => {
    const source = createMemorySource({ data: EMPTY })
    source.deliver(mail('1'), TRIAGE)
    const old = (await source.conversation('thread')).row
    const first = await source.act(['thread'], { type: 'state', state: 'todo' }, '1')
    const second = await source.act(['thread'], { type: 'archive' }, '2')
    await source.undo(second.undo)
    await source.undo(first.undo)

    expect((await source.conversation('thread')).row).toEqual(old)
  })
})

describe('deliver', () => {
  test('starts a conversation and a new sender, once per message', async () => {
    const source = createMemorySource({ data: EMPTY })
    source.deliver(mail('1'), TRIAGE)
    source.deliver(mail('1'), TRIAGE)

    const { row, messages } = await source.conversation('thread')
    expect([row.count, messages.length, row.unread, row.state]).toEqual([1, 1, true, 'new'])
    expect(await source.senders.list({ undecided: true })).toHaveLength(1)
  })

  test("a row shows the mail's own words, not the quoted history under them", async () => {
    const source = createMemorySource({ data: EMPTY })
    const text = 'Yes, Friday works.\n\n> On Monday, Kim wrote:\n> Can we meet?'
    source.deliver(mail('1', { text, quoted: [[text.indexOf('>'), text.length]] }), TRIAGE)

    expect((await source.conversation('thread')).row.snippet).toBe('Yes, Friday works.')
  })

  for (const state of ['snoozed', 'waiting', 'done'] as const) {
    test(`inbound on a ${state} conversation becomes todo`, async () => {
      const source = createMemorySource({ data: EMPTY })
      source.deliver(mail('1'), TRIAGE)
      await source.act(
        ['thread'],
        state === 'snoozed'
          ? { type: 'snooze', until: '2999-01-01T00:00:00.000Z' }
          : { type: 'state', state },
        'k',
      )
      source.deliver(mail('2'), TRIAGE)

      const { row } = await source.conversation('thread')
      expect([row.state, row.snoozeUntil]).toEqual(['todo', undefined])
    })
  }

  test("keeps the owner's lane", async () => {
    const source = createMemorySource({ data: EMPTY })
    source.deliver(mail('1'), TRIAGE)
    await source.classify(['thread'], { lane: 'records' }, 'k')
    source.deliver(mail('2'), TRIAGE)

    const { row } = await source.conversation('thread')
    expect([row.lane, row.state]).toEqual(['records', null])
  })
})
