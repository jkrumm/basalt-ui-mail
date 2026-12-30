import { describe, expect, test } from 'bun:test'
import { createMemorySource, LANES, STATES } from '../../src/core/index.ts'
import type { Conversation } from '../../src/core/index.ts'
import { seedMail } from '../../src/seed/index.ts'

const NOW = new Date('2026-03-15T12:00:00.000Z')
const data = seedMail({ now: NOW })
const all = data.conversations
const messages = all.flatMap((item) => item.messages)
const html = messages.flatMap((message) => (message.html === null ? [] : [message.html]))
const senders = new Map(data.senders.map((sender) => [sender.address, sender]))

function has(predicate: (item: Conversation) => boolean): boolean {
  return all.some(predicate)
}

function hasHtml(pattern: RegExp): boolean {
  return html.some((body) => pattern.test(body))
}

describe('determinism', () => {
  test('the same arguments give the same data, the defaults are seed 1 and 600', () => {
    expect(seedMail({ now: NOW })).toEqual(data)
    expect(seedMail({ seed: 1, now: NOW, conversations: 600 })).toEqual(data)
    expect(all).toHaveLength(600)
  })

  test('another seed gives other mail, another now moves every time', () => {
    expect(seedMail({ seed: 2, now: NOW })).not.toEqual(data)
    const later = seedMail({ now: new Date(NOW.getTime() + 1000) })
    expect(later.conversations.every((item, i) => item.row.at > (all[i]?.row.at ?? ''))).toBe(true)
  })

  test('a count below the shaped ones gives that many', () => {
    for (const conversations of [0, 1, 7]) {
      expect(seedMail({ now: NOW, conversations }).conversations).toHaveLength(conversations)
    }
  })
})

describe('coverage', () => {
  test('two or more accounts, each with mail', () => {
    expect(data.accounts.length).toBeGreaterThanOrEqual(2)
    for (const { id } of data.accounts) expect(has((item) => item.row.accountId === id)).toBe(true)
  })

  test('every lane and state, unread, starred and each setBy', () => {
    for (const lane of LANES) expect(has((item) => item.row.lane === lane)).toBe(true)
    for (const state of STATES) expect(has((item) => item.row.state === state)).toBe(true)
    for (const by of ['rule', 'model', 'owner', 'provider']) {
      expect(has((item) => item.row.setBy === by)).toBe(true)
    }
    expect(has((item) => item.row.unread)).toBe(true)
    expect(has((item) => item.row.starred)).toBe(true)
    for (const { row } of all) {
      expect(row.state === null).toBe(row.lane !== 'people')
      expect(row.snoozeUntil !== undefined).toBe(row.state === 'snoozed')
    }
  })

  test('snoozes in the future and just past', () => {
    const wakes = all.flatMap(({ row }) =>
      row.snoozeUntil === undefined ? [] : [Date.parse(row.snoozeUntil) - NOW.getTime()],
    )
    expect(wakes.some((ms) => ms > 0)).toBe(true)
    expect(wakes.some((ms) => ms < 0 && ms > -3_600_000)).toBe(true)
  })

  test('mailing lists: followed ones in reading, the rest in noise', () => {
    expect(data.lists.some((list) => list.followed)).toBe(true)
    expect(data.lists.some((list) => !list.followed)).toBe(true)
    for (const list of data.lists) {
      expect(list.count30d).toBeGreaterThan(0)
      for (const id of list.conversationIds) {
        const lane = all.find((item) => item.row.id === id)?.row.lane
        expect(lane).toBe(list.followed ? 'reading' : 'noise')
      }
    }
  })

  test('every insight shape', () => {
    expect(
      has(({ row }) => !!row.insight?.ask && !!row.insight.due && row.insight.facts.length > 0),
    ).toBe(true)
    expect(
      has(
        ({ row }) => !!row.insight?.summary && !row.insight.ask && row.insight.facts.length === 0,
      ),
    ).toBe(true)
    expect(has(({ row }) => row.insight === null)).toBe(true)
  })

  test('the first listed To do conversation is from a first-time sender', async () => {
    const page = await createMemorySource({ data }).list({ state: 'todo' })
    const sender = senders.get(page.items[0]?.from.address ?? '')
    expect(sender).toMatchObject({ isNew: true, undecided: true, route: null })
  })

  test('a sender per inbound address, decided ones on every route', () => {
    const inbound = messages.filter((message) => !message.outgoing).map((m) => m.from.address)
    expect([...senders.keys()].toSorted()).toEqual([...new Set(inbound)].toSorted())
    for (const route of ['todo', 'reading', 'records', 'hidden'] as const) {
      expect(data.senders.some((sender) => sender.route === route && !sender.isNew)).toBe(true)
    }
    for (const sender of data.senders) {
      expect(sender.undecided).toBe(sender.route === null)
      expect(sender.undecided).toBe(sender.isNew)
    }
  })
})

describe('awkward shapes', () => {
  test('a long thread with quoted ranges, ascending and apart', () => {
    expect(has((item) => item.messages.length >= 8)).toBe(true)
    for (const { text, quoted } of messages) {
      let end = 0
      for (const [from, to] of quoted) {
        expect(from).toBeGreaterThanOrEqual(end)
        expect(text.slice(from, to).startsWith('> ')).toBe(true)
        end = to
      }
      expect(end).toBeLessThanOrEqual(text.length)
    }
  })

  test('newsletter tables, own dark colors, no colors, a data image', () => {
    expect(hasHtml(/<table[^>]*>.*<table/)).toBe(true)
    expect(hasHtml(/background-color:black;color:whitesmoke/)).toBe(true)
    expect(html.some((body) => !/color|style=/.test(body))).toBe(true)
    expect(hasHtml(/src="data:image\//)).toBe(true)
  })

  test('blocked remote images', () => {
    expect(messages.some((message) => message.blockedImages > 0)).toBe(true)
  })

  test('task, document and topic links with titles, each ref its own', () => {
    const links = all.flatMap((item) => item.links)
    for (const kind of ['task', 'document', 'topic'] as const) {
      expect(links.some((link) => link.kind === kind && link.title !== '')).toBe(true)
    }
    expect(new Set(links.map((link) => link.ref)).size).toBe(links.length)
  })

  test('two attachments with one name, ids their own', () => {
    expect(
      messages.some(
        ({ attachments }) =>
          new Set(attachments.map((a) => a.name)).size === 1 && attachments.length === 2,
      ),
    ).toBe(true)
    const ids = messages.flatMap((message) => message.attachments.map((a) => a.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('an attachment downloads a data: URL of its size', () => {
    const files = messages.flatMap((message) => message.attachments)
    const linked = files.flatMap((file) =>
      file.href === null ? [] : [{ ...file, href: file.href }],
    )
    expect(linked.length).toBeGreaterThan(0)
    for (const { type, size, href } of linked) {
      expect(href.startsWith(`data:${type},`)).toBe(true)
      const bytes = decodeURIComponent(href.slice(href.indexOf(',') + 1))
      expect(bytes).toHaveLength(size)
      expect(bytes).toStartWith('%PDF-')
      expect(Number(/startxref\n(\d+)/.exec(bytes)?.[1])).toBe(bytes.indexOf('xref\n0 6'))
    }
  })

  test('subjects: empty, 500 characters, right to left, emoji', () => {
    expect(has(({ row }) => row.subject === '')).toBe(true)
    expect(has(({ row }) => row.subject.length === 500)).toBe(true)
    expect(has(({ row }) => /[\u0590-\u06ff]/.test(row.subject))).toBe(true)
    expect(has(({ row }) => /\p{Extended_Pictographic}/u.test(row.subject))).toBe(true)
  })
})

describe('safety', () => {
  const everything = JSON.stringify(seedMail({ now: NOW, conversations: 3000 }))

  test('every html is inert', () => {
    for (const body of html) {
      expect(body).not.toMatch(
        /<\s*(script|form|input|button|iframe|object|embed|meta|base|link)\b/i,
      )
      expect(body).not.toMatch(/\son\w+\s*=/i)
      expect(body).not.toMatch(/javascript:|@import|url\(/i)
      expect(body).not.toMatch(/\bsrc="(?!data:)/i)
    }
  })

  test('every address and URL is under a reserved domain', () => {
    const reserved = /(^|\.)example\.(com|org|net)$/
    const hosts = [
      // The lookbehind starts a match at the head of a run only; without it the seed's long runs make this quadratic.
      ...everything.matchAll(/(?<![\w.+-])[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g),
      ...everything.matchAll(/(?:https?:)?\/\/([\w-]+(?:\.[\w-]+)+)/g),
    ].map((match) => match[1] ?? '')
    expect(hosts.length).toBeGreaterThan(1000)
    expect(hosts.filter((host) => !reserved.test(host))).toEqual([])
    for (const list of data.lists) expect(list.id).toMatch(reserved)
  })
})
