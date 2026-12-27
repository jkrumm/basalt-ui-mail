/**
 * The search of the mail bar and the chips over its results. The bar's box writes the query after a pause; the chips
 * narrow the results with the operators the box reads (`is:unread`, `has:attachment`, `is:starred`) and keep every
 * other term.
 */
import { formatQuery, parseQuery } from '../core/query.js'
import type { QueryTerm } from '../core/query.js'

/** How long the box waits for the next key before the page reads the query again. */
export const SEARCH_DEBOUNCE_MS = 250

export type Chip = { value: string; label: string; term: QueryTerm }

export const CHIPS: readonly Chip[] = [
  { value: 'unread', label: 'Unread', term: { field: 'is', value: 'unread', negated: false } },
  {
    value: 'attachment',
    label: 'Attachment',
    term: { field: 'has', value: 'attachment', negated: false },
  },
  { value: 'starred', label: 'Starred', term: { field: 'is', value: 'starred', negated: false } },
]

const sameTerm = (a: QueryTerm, b: QueryTerm): boolean =>
  a.field === b.field && a.value === b.value && a.negated === b.negated

const isChip = (term: QueryTerm): boolean => CHIPS.some((chip) => sameTerm(term, chip.term))

/** The values of the chips the query holds. */
export function chipsIn(query: string): string[] {
  const { terms } = parseQuery(query)
  return CHIPS.filter((chip) => terms.some((term) => sameTerm(term, chip.term))).map(
    (chip) => chip.value,
  )
}

/** The query with exactly the chosen chips on; every other term stays as the owner typed it. */
export function withChips(query: string, chosen: readonly string[]): string {
  const typed = parseQuery(query).terms.filter((term) => !isChip(term))
  const on = CHIPS.filter((chip) => chosen.includes(chip.value)).map((chip) => chip.term)
  return formatQuery({ terms: [...typed, ...on] })
}
