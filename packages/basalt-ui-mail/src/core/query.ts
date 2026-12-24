import type { Address, ConversationRow, Message } from './types.js'

/** A term's field: free text, or one operator's field. */
export type QueryField = 'text' | 'to' | 'subject' | 'has' | 'is' | 'before' | 'after' | 'from'

/** One condition. `negated` inverts it; `value` is the text, the address part, the state or the day. */
export interface QueryTerm {
  field: QueryField
  value: string
  negated: boolean
}

/** Terms are ANDed. */
export interface Query {
  terms: QueryTerm[]
}

const SPACE = /\s/
const OPERATOR = /([A-Za-z]+):/y
const DAY = /^\d{4}-\d{2}-\d{2}$/

function dayStart(day: string): number {
  return Date.parse(`${day}T00:00:00Z`)
}

/** A real calendar day, YYYY-MM-DD, in UTC: 2026-02-30 is not one. */
function isDay(value: string): boolean {
  if (!DAY.test(value)) return false
  const at = dayStart(value)
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value
}

function classify(
  name: string | null,
  raw: string,
  value: string,
  negated: boolean,
): QueryTerm | null {
  const asText = (text: string): QueryTerm | null =>
    text === '' ? null : { field: 'text', value: text, negated }
  if (name === null) return asText(value)
  const lower = value.toLowerCase()
  // An unknown operator or a bad value is text: the operator and value as written, quotes dropped.
  const fallback = asText(raw + value)
  switch (name) {
    case 'from':
    case 'to':
    case 'subject':
      return value === '' ? fallback : { field: name, value, negated }
    case 'has':
      return lower === 'attachment' ? { field: 'has', value: 'attachment', negated } : fallback
    case 'is':
      return lower === 'unread' || lower === 'starred'
        ? { field: 'is', value: lower, negated }
        : fallback
    case 'before':
    case 'after':
      return isDay(value) ? { field: name, value, negated } : fallback
    default:
      return fallback
  }
}

/** Reads the term that starts at `start` (a non-space character); returns where the next one starts. */
function readTerm(input: string, start: number): { term: QueryTerm | null; next: number } {
  let i = start
  const negated = input[i] === '-' && i + 1 < input.length && !SPACE.test(input[i + 1] ?? '')
  if (negated) i += 1
  OPERATOR.lastIndex = i
  const operator = OPERATOR.exec(input)
  if (operator !== null) i = OPERATOR.lastIndex
  let value: string
  if (input[i] === '"') {
    const close = input.indexOf('"', i + 1)
    value = input.slice(i + 1, close === -1 ? undefined : close)
    i = close === -1 ? input.length : close + 1
  } else {
    let end = i
    while (end < input.length && !SPACE.test(input[end] ?? '')) end += 1
    value = input.slice(i, end)
    i = end
  }
  const term = classify(operator?.[1]?.toLowerCase() ?? null, operator?.[0] ?? '', value, negated)
  return { term, next: i }
}

/**
 * Reads a search string: `from:` `to:` `subject:` `has:attachment` `is:unread` `is:starred`
 * `before:YYYY-MM-DD` `after:YYYY-MM-DD`, a `"quoted phrase"`, a leading `-` to negate. Never throws:
 * an unknown operator or a bad value is a text term.
 */
export function parseQuery(input: string): Query {
  const terms: QueryTerm[] = []
  let i = 0
  while (i < input.length) {
    if (SPACE.test(input[i] ?? '')) {
      i += 1
      continue
    }
    const { term, next } = readTerm(input, i)
    if (term !== null) terms.push(term)
    i = next
  }
  return { terms }
}

function quoted(value: string): string {
  const bare =
    value !== '' &&
    !SPACE.test(value) &&
    !value.startsWith('"') &&
    !value.startsWith('-') &&
    !/^[A-Za-z]+:/.test(value)
  return bare ? value : `"${value}"`
}

function formatTerm({ field, value, negated }: QueryTerm): string {
  const sign = negated ? '-' : ''
  return field === 'text' ? sign + quoted(value) : `${sign}${field}:${quoted(value)}`
}

/** The string that parses back to the same terms. */
export function formatQuery(query: Query): string {
  return query.terms.map(formatTerm).join(' ')
}

function personHolds(wanted: string, address: Address): boolean {
  return [address.name, address.address].some((text) => text?.toLowerCase().includes(wanted))
}

function termHolds(term: QueryTerm, row: ConversationRow, messages: readonly Message[]): boolean {
  const wanted = term.value.toLowerCase()
  const has = (text: string | null): boolean => text?.toLowerCase().includes(wanted) ?? false
  switch (term.field) {
    case 'text':
      return (
        [row.subject, row.snippet, row.from.name, row.from.address].some(has) ||
        messages.some((message) => has(message.text))
      )
    case 'from':
      return personHolds(wanted, row.from) || messages.some((m) => personHolds(wanted, m.from))
    case 'to':
      return messages.some((m) => [...m.to, ...m.cc].some((a) => personHolds(wanted, a)))
    case 'subject':
      return has(row.subject)
    case 'has':
      return row.hasAttachments
    case 'is':
      return term.value === 'unread' ? row.unread : row.starred
    case 'before':
      return Date.parse(row.at) < dayStart(term.value)
    case 'after':
      return Date.parse(row.at) >= dayStart(term.value)
  }
}

/** Whether a conversation holds every term of `query`, case-blind. An empty query holds everything. */
export function matchesQuery(
  row: ConversationRow,
  messages: readonly Message[],
  query: string,
): boolean {
  return parseQuery(query).terms.every((term) => termHolds(term, row, messages) !== term.negated)
}
