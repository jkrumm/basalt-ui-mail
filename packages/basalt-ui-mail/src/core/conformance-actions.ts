// The writing rules every MailSource keeps, as cases like those of conformance.ts. The harness's clock runs with the
// real one. That `send` needs a session is each source's own test: no harness can lock a source.

import { cases, check, conversation, equal, fails, mailbox, show } from './conformance-kit.js'
import type { Body, ConformanceCase, ConformanceHarness } from './conformance-kit.js'
import type { MailSource } from './source.js'
import type { ConversationRow, Draft, Link, MailData } from './types.js'

const HOUR = 3_600_000

let keys = 0
/** A key no call of this process has used: a host's store may outlive a case. */
function newKey(): string {
  keys += 1
  return `conformance-${Date.now()}-${keys}`
}

async function row(source: MailSource, id: string): Promise<ConversationRow> {
  return (await source.conversation(id)).row
}

async function states(source: MailSource, ...ids: string[]): Promise<unknown[]> {
  return Promise.all(ids.map(async (id) => (await row(source, id)).state))
}

function reply(change: Partial<Draft> = {}): Draft {
  return {
    accountId: 'home',
    conversationId: 'hello',
    mode: 'reply',
    to: [{ name: 'Noor Quill', address: 'noor@example.net' }],
    cc: [],
    bcc: [],
    subject: 'Re: Subject of hello',
    text: 'Thursday works.',
    html: null,
    attachments: [],
    ...change,
  }
}

/** Archive, trash and spam: the conversation is done, and undo brings it back as it was. */
function putAway(type: 'archive' | 'trash'): Body {
  return async ({ source }) => {
    const seen: (string[] | null)[] = []
    source.watch(({ ids }) => seen.push(ids))
    const old = [await row(source, 'offer'), await row(source, 'hello')]
    const { undo } = await source.act(['offer', 'hello'], { type }, newKey())
    equal(await states(source, 'offer', 'hello'), ['done', 'done'], type)
    check(seen.length > 0, `${type} was not reported to watch`)
    const reports = seen.length
    await source.undo(undo)
    equal([await row(source, 'offer'), await row(source, 'hello')], old, `undo of ${type}`)
    check(seen.length > reports, 'the undo was not reported to watch')
  }
}

/** `mailbox()` with a second and newer first-time sender, and an old one without a route. */
function newSenders(): MailData {
  const data = mailbox()
  data.conversations.push(
    conversation('intro', '2026-03-07T08:00:00.000Z', {
      from: { name: 'Sol Reed', address: 'sol@example.org' },
    }),
  )
  const blank = { route: null, images: false, undecided: true }
  data.senders.push(
    { ...blank, address: 'sol@example.org', isNew: true },
    { ...blank, address: 'old@example.org', isNew: false },
  )
  return data
}

const CASES: [name: string, body: Body, data?: () => MailData][] = [
  ['archive-undo', putAway('archive')],
  [
    'done-archives',
    async ({ source }) => {
      const { undo } = await source.act(['offer'], { type: 'state', state: 'done' }, newKey())
      equal(await states(source, 'offer'), ['done'], 'state done')
      await source.undo(undo)
      equal(await states(source, 'offer'), ['todo'], 'undo of done')
    },
  ],
  ['trash-undo', putAway('trash')],
  [
    'spam-inbox',
    async ({ source }) => {
      await source.act(['offer'], { type: 'spam' }, newKey())
      equal(await states(source, 'offer'), ['done'], 'spam')
      await source.act(['offer', 'receipt'], { type: 'inbox' }, newKey())
      equal(await states(source, 'offer', 'receipt'), ['new', null], 'back in the inbox')
    },
  ],
  [
    'read-star',
    async ({ source }) => {
      const flags = async (): Promise<boolean[]> => {
        const { unread, starred } = await row(source, 'hello')
        return [unread, starred]
      }
      const read = await source.act(['hello'], { type: 'read' }, newKey())
      await source.act(['hello'], { type: 'star' }, newKey())
      equal(await flags(), [false, true], 'read and star')
      await source.undo(read.undo)
      equal(await flags(), [true, true], 'undo of read keeps the later star')
      await source.act(['hello'], { type: 'unstar' }, newKey())
      await source.act(['hello'], { type: 'read' }, newKey())
      await source.act(['hello'], { type: 'unread' }, newKey())
      equal(await flags(), [true, false], 'unstar and unread')
    },
  ],
  [
    'state',
    async ({ source }) => {
      await source.act(['hello', 'receipt'], { type: 'state', state: 'waiting' }, newKey())
      equal(await states(source, 'hello', 'receipt'), ['waiting', null], 'records carry no state')
      equal((await row(source, 'hello')).setBy, 'owner', 'setBy')
    },
  ],
  [
    'snooze-wake',
    async ({ source, advance }) => {
      const until = new Date(Date.now() + HOUR).toISOString()
      await source.act(['offer'], { type: 'snooze', until }, newKey())
      const asleep = await row(source, 'offer')
      equal([asleep.state, asleep.snoozeUntil], ['snoozed', until], 'snoozed')
      await advance(HOUR + 1000)
      const awake = await row(source, 'offer')
      equal([awake.state, awake.snoozeUntil ?? null], ['todo', null], 'the state before')
    },
  ],
  [
    'act-key',
    async ({ source }) => {
      const key = newKey()
      const first = await source.act(['hello'], { type: 'star' }, key)
      await source.act(['hello'], { type: 'unstar' }, newKey())
      equal(await source.act(['hello'], { type: 'star' }, key), first, 'the first answer')
      equal((await row(source, 'hello')).starred, false, 'a repeated key changes nothing')
    },
  ],
  [
    'act-unknown',
    async ({ source }) => {
      await fails(
        () => source.act(['offer', 'no-such-conversation'], { type: 'archive' }, newKey()),
        'not-found',
        'an unknown id',
      )
      equal(await states(source, 'offer'), ['todo'], 'all or nothing')
    },
  ],
  [
    'draft',
    async ({ source }) => {
      const saved = await source.draft.save(reply())
      equal(await source.draft.get(saved.id), saved, 'get')
      equal((await source.conversation('hello')).draftId, saved.id, 'draftId')
      const changed = await source.draft.save({ ...saved, text: 'Friday works.' })
      equal([changed.id, changed.text], [saved.id, 'Friday works.'], 'replaced by id')
      check(changed.version > saved.version, 'the version did not move')
      await fails(() => source.draft.save(saved), 'conflict', 'an older version')
      await source.draft.discard(saved.id)
      await fails(() => source.draft.get(saved.id), 'not-found', 'a discarded draft')
      equal((await source.conversation('hello')).draftId, null, 'draftId after discard')
    },
  ],
  [
    'send-undo',
    async ({ source, advance }) => {
      const draft = await source.draft.save(reply())
      const before = Date.now()
      const item = await source.send(draft.id, draft.version, newKey())
      equal(item.status, 'queued', 'status')
      const wait = Date.parse(item.sendAt) - before
      check(wait >= 9000 && wait <= 12_000, `sendAt is ${wait} ms away, not 10 s`)
      await source.undo(item.undo)
      await advance(20_000)
      equal((await row(source, 'hello')).count, 1, 'a cancelled mail stays')
      equal(
        (await source.outbox()).find((entry) => entry.id === item.id)?.status,
        'cancelled',
        'outbox',
      )
      const again = await source.send(draft.id, draft.version, newKey())
      await advance(20_000)
      await fails(() => source.undo(again.undo), 'conflict', 'undo of a mail that left')
    },
  ],
  [
    'send-once',
    async ({ source, advance }) => {
      const draft = await source.draft.save(reply({ text: 'Does Friday work?' }))
      await fails(
        () => source.send(draft.id, draft.version - 1, newKey()),
        'conflict',
        'an older version',
      )
      const key = newKey()
      const first = await source.send(draft.id, draft.version, key)
      equal(await source.send(draft.id, draft.version, key), first, 'the first answer')
      await advance(20_000)
      const thread = await source.conversation('hello')
      equal([thread.row.count, thread.messages.length], [2, 2], 'sent once')
      equal(thread.messages[1]?.outgoing, true, 'outgoing')
      equal([thread.row.state, thread.draftId], ['waiting', null], 'a question waits')
      const statement = await source.draft.save(reply())
      await source.send(statement.id, statement.version, newKey())
      await advance(20_000)
      equal(await states(source, 'hello'), ['done'], 'a statement is done')
    },
  ],
  [
    'senders',
    async ({ source }) => {
      const undecided = async (): Promise<string[]> =>
        (await source.senders.list({ undecided: true })).map((sender) => sender.address)
      equal(await undecided(), ['sol@example.org', 'noor@example.net'], 'new, newest first')
      const set = await source.senders.set('noor@example.net', { route: 'reading', images: true })
      equal([set.route, set.images, set.undecided], ['reading', true, false], 'set')
      equal(await source.senders.get('noor@example.net'), set, 'get')
      equal(await undecided(), ['sol@example.org'], 'a route decides')
    },
    newSenders,
  ],
  [
    'lists',
    async ({ source }) => {
      const place = async (): Promise<unknown[]> => {
        const { lane, state } = await row(source, 'digest')
        return [lane, state]
      }
      equal((await source.lists.follow('digest.example.org', false)).followed, false, 'unfollow')
      equal(await place(), ['noise', null], 'unfollowed')
      await source.lists.follow('digest.example.org', true)
      equal(await place(), ['reading', 'new'], 'followed')
      equal(
        (await source.lists.get()).map((list) => [list.id, list.followed]),
        [['digest.example.org', true]],
        'get',
      )
    },
  ],
  [
    'suggest',
    async ({ source }) => {
      const old = await source.conversation('hello')
      const { text } = await source.suggest('hello')
      check(text.trim() !== '', 'the suggestion is empty')
      equal(await source.conversation('hello'), old, 'a suggestion changes nothing')
      equal(await source.outbox(), [], 'and sends nothing')
      await fails(() => source.suggest('no-such-conversation'), 'not-found', 'suggest')
    },
  ],
  [
    'classify-undo',
    async ({ source }) => {
      const old = await row(source, 'offer')
      const key = newKey()
      const first = await source.classify(['offer'], { lane: 'records' }, key)
      const moved = await row(source, 'offer')
      equal([moved.lane, moved.state, moved.setBy], ['records', null, 'owner'], 'records')
      equal(await source.classify(['offer'], { lane: 'records' }, key), first, 'the first answer')
      await source.undo(first.undo)
      equal(await row(source, 'offer'), old, 'undo')
      await source.classify(['receipt'], { lane: 'people', state: 'todo' }, newKey())
      const back = await row(source, 'receipt')
      equal([back.lane, back.state], ['people', 'todo'], 'lane and state at once')
    },
  ],
  [
    'attachment',
    async ({ source }) => {
      const draft = await source.draft.save(reply())
      const file = { name: 'plan.txt', type: 'text/plain', bytes: new Uint8Array([1, 2, 3]) }
      const added = await source.attachment.add(draft.id, file)
      check(added.version > draft.version, 'the version did not move')
      equal(
        added.attachments.map(({ name, type, size }) => [name, type, size]),
        [['plan.txt', 'text/plain', 3]],
        'add',
      )
      await fails(
        () =>
          source.attachment.add(draft.id, {
            ...file,
            bytes: new Uint8Array(25 * 1024 * 1024 + 1),
          }),
        'invalid',
        'over 25 MB',
      )
      const removed = await source.attachment.remove(draft.id, added.attachments[0]?.id ?? '')
      equal(removed.attachments, [], 'remove')
      check(removed.version > added.version, 'the version did not move')
    },
  ],
  [
    'link',
    async ({ source }) => {
      const link: Link = {
        kind: 'topic',
        ref: 'topic-1',
        href: 'https://example.com/topics/1',
        title: 'Harbour',
      }
      equal(await source.link('hello', link), [link], 'link')
      const renamed = { ...link, title: 'Harbour works' }
      equal(await source.link('hello', renamed), [renamed], 'one link per kind and ref')
      const task: Link = { ...link, kind: 'task' }
      equal((await source.link('hello', task)).length, 2, 'another kind')
      equal((await source.conversation('hello')).links.length, 2, show(task))
    },
  ],
  [
    'unlink',
    async ({ source }) => {
      const kept = (await source.conversation('offer')).links.filter(({ ref }) => ref !== 'task-7')
      equal(await source.unlink('offer', 'task-7'), kept, 'unlink by ref')
      equal(await source.unlink('offer', 'no-such-ref'), kept, 'an unknown ref')
      equal((await source.conversation('offer')).links, kept, 'conversation')
    },
  ],
]

/** The 19 writing cases; `make` gives a fresh source holding `data` per case. */
export function mailActionsConformance(
  make: (data: MailData) => ConformanceHarness | Promise<ConformanceHarness>,
): ConformanceCase[] {
  return cases(CASES, make)
}
