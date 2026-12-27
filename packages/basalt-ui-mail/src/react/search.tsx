/**
 * The search box of the mail bar and the chips over its results. The box is a plain store: it shows what the owner types
 * at once and gives the page the query 250 ms after the last key, or at once when it is cleared. The chips narrow the
 * results with the operators the box reads (`is:unread`, `has:attachment`, `is:starred`) and keep every other term.
 */
import { useEffect, useRef, useState } from 'react'
import { externalField } from 'basalt-ui'
import type { ControlHandle, PlainStore } from 'basalt-ui'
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

export type SearchBox = {
  /** The box's field, which `PageSearch` takes as its `state`. */
  field: ControlHandle<string>
  /** Sets the box's text and commits it at once: what a chip does. */
  choose: (text: string) => void
}

type Store = {
  store: PlainStore<string>
  choose: (text: string) => void
  follow: (committed: string) => void
  dispose: () => void
}

/** The text of the box, and the timer that commits it. A committed query another route set moves the box too. */
function createStore(start: string, commit: (query: string) => void): Store {
  let text = start
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listen of listeners) listen()
  }
  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
  }
  const write = (next: string): void => {
    cancel()
    text = next
    notify()
    commit(next)
  }
  return {
    store: {
      get: () => text,
      set: (next) => {
        cancel()
        text = next
        notify()
        if (next.trim() === '') {
          commit(next)
          return
        }
        timer = setTimeout(() => {
          timer = undefined
          commit(text)
        }, SEARCH_DEBOUNCE_MS)
      },
      subscribe: (listen) => {
        listeners.add(listen)
        return () => {
          listeners.delete(listen)
        }
      },
    },
    choose: write,
    follow: (committed) => {
      if (timer !== undefined || committed === text) return
      text = committed
      notify()
    },
    dispose: cancel,
  }
}

/** The box of the mail bar: `committed` is the query the page shows, `commit` takes the query the box settles on. */
export function useSearchBox(committed: string, commit: (query: string) => void): SearchBox {
  const latest = useRef(commit)
  latest.current = commit
  const [box] = useState(() => {
    const store = createStore(committed, (query) => latest.current(query))
    const field = externalField(store.store, { key: 'mail-query', kind: 'string', fallback: '' })
    return { ...store, field }
  })
  useEffect(() => box.follow(committed), [box, committed])
  useEffect(() => () => box.dispose(), [box])
  return box
}
