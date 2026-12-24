import { describe, expect, test } from 'bun:test'
import type { ConversationRow, Message } from '../../src/core/index.ts'
import { formatQuery, matchesQuery, parseQuery } from '../../src/core/index.ts'

const row = (over: Partial<ConversationRow> = {}): ConversationRow => ({
  id: 'c1',
  accountId: 'work',
  subject: 'Marzipan offer',
  snippet: 'Hello there',
  from: { name: 'Quill Harbour', address: 'quill@example.net' },
  count: 1,
  unread: true,
  starred: false,
  hasAttachments: true,
  at: '2026-03-02T10:00:00.000Z',
  lane: 'people',
  state: 'new',
  setBy: 'rule',
  insight: null,
  ...over,
})

const message = (text: string, over: Partial<Message> = {}): Message => ({
  id: 'm1',
  from: { name: null, address: 'quill@example.net' },
  to: [{ name: null, address: 'owner@example.org' }],
  cc: [],
  at: '2026-03-02T10:00:00.000Z',
  text,
  html: null,
  blockedImages: 0,
  outgoing: false,
  quoted: [],
  attachments: [],
  ...over,
})

const term = (field: string, value: string, negated = false) => ({ field, value, negated })

describe('parseQuery', () => {
  test('reads each operator as its field', () => {
    expect(parseQuery('from:a@x.io').terms).toEqual([term('from', 'a@x.io')])
    expect(parseQuery('to:bob').terms).toEqual([term('to', 'bob')])
    expect(parseQuery('subject:offer').terms).toEqual([term('subject', 'offer')])
    expect(parseQuery('has:attachment').terms).toEqual([term('has', 'attachment')])
    expect(parseQuery('is:unread').terms).toEqual([term('is', 'unread')])
    expect(parseQuery('is:starred').terms).toEqual([term('is', 'starred')])
    expect(parseQuery('before:2026-03-02').terms).toEqual([term('before', '2026-03-02')])
    expect(parseQuery('after:2026-01-31').terms).toEqual([term('after', '2026-01-31')])
  })

  test('operator names and state words are case-blind', () => {
    expect(parseQuery('FROM:Quill IS:UNREAD').terms).toEqual([
      term('from', 'Quill'),
      term('is', 'unread'),
    ])
  })

  test('a quoted phrase is one text term, also after an operator', () => {
    expect(parseQuery('"b c"').terms).toEqual([term('text', 'b c')])
    expect(parseQuery('subject:"marzipan offer"').terms).toEqual([
      term('subject', 'marzipan offer'),
    ])
  })

  test('a leading minus negates the term', () => {
    expect(
      parseQuery('-from:a "b c"')
        .terms.map((t) => t.field + ':' + t.negated)
        .join(' '),
    ).toBe('from:true text:false')
    expect(parseQuery('-"b c"').terms).toEqual([term('text', 'b c', true)])
    expect(parseQuery('-offer').terms).toEqual([term('text', 'offer', true)])
  })

  test('terms are separate conditions, ANDed by the matcher', () => {
    expect(parseQuery('from:quill   marzipan').terms).toEqual([
      term('from', 'quill'),
      term('text', 'marzipan'),
    ])
  })

  test('an unknown operator, a bad value or a bare operator is text', () => {
    expect(parseQuery('foo:bar').terms).toEqual([term('text', 'foo:bar')])
    expect(parseQuery('has:pdf').terms).toEqual([term('text', 'has:pdf')])
    expect(parseQuery('is:read').terms).toEqual([term('text', 'is:read')])
    expect(parseQuery('before:2026-02-30').terms).toEqual([term('text', 'before:2026-02-30')])
    expect(parseQuery('after:soon').terms).toEqual([term('text', 'after:soon')])
    expect(parseQuery('from:').terms).toEqual([term('text', 'from:')])
    expect(parseQuery('is:"read"').terms).toEqual([term('text', 'is:read')])
    expect(parseQuery('before:"2026-02-30"').terms).toEqual([term('text', 'before:2026-02-30')])
  })

  test('a phrase left open runs to the end of the input', () => {
    expect(parseQuery('"abc def').terms).toEqual([term('text', 'abc def')])
  })

  test('an empty or blank input has no terms and never throws', () => {
    expect(parseQuery('').terms).toEqual([])
    expect(parseQuery('   ').terms).toEqual([])
    expect(parseQuery('""').terms).toEqual([])
    expect(parseQuery('-').terms).toEqual([term('text', '-')])
    for (const input of ['"', '-"', ':', 'a:"', '"""', 'before:', '-:-', '\t\n"x" y']) {
      expect(() => parseQuery(input)).not.toThrow()
    }
  })
})

describe('formatQuery', () => {
  test('parses back to the same terms', () => {
    const inputs = [
      'from:quill marzipan',
      '-from:"a b" "c d"',
      'subject:offer has:attachment is:unread -is:starred',
      'before:2026-03-02 after:2026-01-31',
      'foo:bar -"-x" "from:x" a"b',
      'from: "" lone -',
    ]
    for (const input of inputs) {
      const once = parseQuery(input)
      expect(parseQuery(formatQuery(once))).toEqual(once)
    }
  })

  test('quotes what would otherwise read as an operator or a space', () => {
    expect(formatQuery({ terms: [term('text', 'from:x')] })).toBe('"from:x"')
    expect(formatQuery({ terms: [term('text', 'a b', true)] })).toBe('-"a b"')
    expect(formatQuery({ terms: [term('from', 'quill')] })).toBe('from:quill')
  })
})

describe('matchesQuery', () => {
  const messages = [message('The harbour lease is attached.')]

  test('an empty query holds everything', () => {
    expect(matchesQuery(row(), messages, '')).toBe(true)
    expect(matchesQuery(row(), messages, '   ')).toBe(true)
  })

  test('free text is case-blind over subject, snippet, sender and message text', () => {
    expect(matchesQuery(row(), messages, 'MARZIPAN')).toBe(true)
    expect(matchesQuery(row(), messages, 'there')).toBe(true)
    expect(matchesQuery(row(), messages, 'quill@example')).toBe(true)
    expect(matchesQuery(row(), messages, 'LEASE')).toBe(true)
    expect(matchesQuery(row(), messages, 'zeppelin')).toBe(false)
  })

  test('a quoted phrase must appear as written', () => {
    expect(matchesQuery(row(), messages, '"harbour lease"')).toBe(true)
    expect(matchesQuery(row(), messages, '"lease harbour"')).toBe(false)
  })

  test('from: matches the row sender or any message sender, by name or address', () => {
    expect(matchesQuery(row(), messages, 'from:quill')).toBe(true)
    expect(matchesQuery(row(), messages, 'from:example.net')).toBe(true)
    expect(
      matchesQuery(row({ from: { name: null, address: 'x@y.z' } }), messages, 'from:quill'),
    ).toBe(true)
    expect(matchesQuery(row(), messages, 'from:owner')).toBe(false)
  })

  test('to: matches a recipient of any message, cc included', () => {
    expect(matchesQuery(row(), messages, 'to:owner@example.org')).toBe(true)
    const copied = [message('hi', { to: [], cc: [{ name: 'Ann', address: 'ann@x.io' }] })]
    expect(matchesQuery(row(), copied, 'to:ann')).toBe(true)
    expect(matchesQuery(row(), copied, 'to:owner')).toBe(false)
  })

  test('subject: matches the subject only', () => {
    expect(matchesQuery(row(), messages, 'subject:offer')).toBe(true)
    expect(matchesQuery(row(), messages, 'subject:lease')).toBe(false)
  })

  test('has:attachment, is:unread and is:starred read the row flags', () => {
    expect(matchesQuery(row(), messages, 'has:attachment')).toBe(true)
    expect(matchesQuery(row({ hasAttachments: false }), messages, 'has:attachment')).toBe(false)
    expect(matchesQuery(row(), messages, 'is:unread')).toBe(true)
    expect(matchesQuery(row({ unread: false }), messages, 'is:unread')).toBe(false)
    expect(matchesQuery(row(), messages, 'is:starred')).toBe(false)
    expect(matchesQuery(row({ starred: true }), messages, 'is:starred')).toBe(true)
  })

  test('before: and after: compare the day of the latest message in UTC', () => {
    const at = row({ at: '2026-03-02T10:00:00.000Z' })
    expect(matchesQuery(at, messages, 'before:2026-03-03')).toBe(true)
    expect(matchesQuery(at, messages, 'before:2026-03-02')).toBe(false)
    expect(matchesQuery(at, messages, 'after:2026-03-02')).toBe(true)
    expect(matchesQuery(at, messages, 'after:2026-03-03')).toBe(false)
  })

  test('a negated term excludes what it matches', () => {
    expect(matchesQuery(row(), messages, '-from:quill')).toBe(false)
    expect(matchesQuery(row(), messages, '-from:owner')).toBe(true)
    expect(matchesQuery(row(), messages, '-zeppelin')).toBe(true)
    expect(matchesQuery(row(), messages, '-marzipan')).toBe(false)
  })

  test('every term must hold', () => {
    expect(matchesQuery(row(), messages, 'from:quill is:unread lease')).toBe(true)
    expect(matchesQuery(row(), messages, 'from:quill is:starred')).toBe(false)
  })
})
