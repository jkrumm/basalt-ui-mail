/**
 * What `MailPage` reads and writes: the rows of a tab, the watch that keeps every answer fresh, and the owner's writes
 * with their toasts. The queries themselves are in `../queries`.
 */
import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import type { InfiniteData } from '@tanstack/react-query'
import { notify } from 'basalt-ui'
import type { QueryStateLike } from 'basalt-ui/cards'
import { combineQueries, shotState } from 'basalt-ui/data'
import type { ConversationPage, MailSource } from '../core/source.js'
import type { Action, ConversationRow, Link, SavedDraft, Sender } from '../core/types.js'
import { MAIL, listQuery } from '../queries/index.js'
import type { Listing } from '../queries/index.js'
import { holdDraft } from './composer.js'
import { lostNotice } from './draft.js'
import { newKey } from './key.js'
import { ROUTE } from './screener.js'
import type { Route } from './screener.js'
import type { Verdict } from './more.js'

export type MailTab =
  | 'inbox'
  | 'updates'
  | 'reading'
  | 'waiting'
  | 'snoozed'
  | 'drafts'
  | 'sent'
  | 'done'
  | 'all'

/** What a tab shows: one list, or for the inbox two, the second below the whole of the first. */
const LISTINGS: Record<Exclude<MailTab, 'drafts'>, readonly [Listing, Listing?]> = {
  inbox: [{ state: 'new' }, { state: 'todo' }],
  updates: [{ lane: 'records' }],
  waiting: [{ state: 'waiting' }],
  snoozed: [{ state: 'snoozed' }],
  sent: [{ sent: true }],
  reading: [{ lane: 'reading' }],
  done: [{ state: 'done' }],
  all: [{}],
}

/** What a search lists: every lane and state, in one list. */
const SEARCHING = LISTINGS.all

/** Whether a listing holds a mail wherever it goes: what was sent, and everything without a search. */
const keeps = ({ sent, lane, state, query }: Listing): boolean =>
  sent === true || (lane === undefined && state === undefined && query === undefined)

/** Whether a tab lists a mail of this lane and state. */
export function lists(tab: MailTab, row: Pick<ConversationRow, 'lane' | 'state'>): boolean {
  // Drafts lists unsent mail, which no conversation row is.
  if (tab === 'drafts') return false
  // What was sent stays sent, wherever the mail is moved.
  if (tab === 'sent') return true
  return LISTINGS[tab].some(
    (listing) =>
      listing !== undefined &&
      (listing.lane === undefined || listing.lane === row.lane) &&
      (listing.state === undefined || listing.state === row.state),
  )
}

/** Reads again what a change at the source touched. */
export function useWatch(source: MailSource): void {
  const client = useQueryClient()
  useEffect(
    () =>
      source.watch(({ ids }) => {
        void client.invalidateQueries({
          predicate: ({ queryKey: [, kind, id] }) =>
            ids === null ||
            kind === 'list' ||
            kind === 'drafts' ||
            kind === 'outbox' ||
            (kind === 'conversation' && ids.includes(id as string)),
        })
      }),
    [source, client],
  )
}

export type Feed = {
  /** The query state a frame reads; `data` is absent until every list of the tab answered. */
  phase: QueryStateLike & { data?: ConversationRow[] | undefined }
  hasMore: boolean
  loadMore: () => void
}

/** The key of the one toast that says a further page did not come. */
const MORE = 'mail-more'

/** What a feed is narrowed to; without an account it holds every one. */
export type FeedFilter = { query?: string | undefined; account?: string | undefined }

/** The rows of a tab. The second list shows only once the first is loaded to its end, so no row lands above another. */
export function useFeed(
  source: MailSource,
  tab: MailTab,
  { query, account }: FeedFilter = {},
): Feed {
  const searching = query !== undefined && query.trim() !== ''
  // Drafts has no list of conversations: the inbox is read on, for the counts its answer carries.
  const [one, two] = searching ? SEARCHING : LISTINGS[tab === 'drafts' ? 'inbox' : tab]
  const narrowed = { ...(searching && { query }), ...(account !== undefined && { account }) }
  const first = useInfiniteQuery(listQuery(source, { ...one, ...narrowed }))
  const second = useInfiniteQuery({
    ...listQuery(source, { ...(two ?? one), ...narrowed }),
    enabled: two !== undefined,
  })

  const all = two === undefined ? [first] : [first, second]
  const shown = first.hasNextPage ? [first] : all
  const rows = shown.flatMap((list) => list.data?.pages ?? []).flatMap((page) => page.items)
  const ready = all.every((list) => list.data !== undefined)
  const state = combineQueries(...all)
  const phase: Feed['phase'] = shotState({
    ...state,
    refetch: () => Promise.all(all.map((list) => list.refetch())),
    // A page that failed to load further down leaves the rows above it standing.
    isError: state.isError && !ready,
    // A row that changed state between two answers is in both.
    data: ready ? [...new Map(rows.map((row) => [row.id, row])).values()] : undefined,
  })

  // What was asked for outlives a refetch that cancels the page on its way: a watch can fire at any time.
  const feed = JSON.stringify([tab, narrowed])
  const pages = all.reduce((sum, list) => sum + (list.data?.pages.length ?? 0), 0)
  const [wanted, setWanted] = useState({ feed, pages: 0 })
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = shown.at(-1) ?? first
  const due = wanted.feed === feed && pages < wanted.pages
  useEffect(() => {
    if (due && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage()
  }, [due, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage])

  useEffect(() => {
    if (!isFetchNextPageError) return
    notify('error', {
      message: 'Could not load more mail',
      key: MORE,
      action: { label: 'Try again', run: () => void fetchNextPage() },
    })
    return () => void notify.dismiss(MORE)
  }, [isFetchNextPageError, fetchNextPage])

  return { phase, hasMore: hasNextPage, loadMore: () => setWanted({ feed, pages: pages + 1 }) }
}

/** What the host's task system answers for a new task. */
export type MailTask = Omit<Link, 'kind'>

export type MailWrites = {
  /** Writes at once and offers Undo. `leaves`: the row goes from the lists before the source answers. */
  settle: (
    row: ConversationRow,
    change: Action | Verdict,
    toast: { done: string; failed: string },
    options: { leaves: boolean; onUndone: () => void },
  ) => Promise<void>
  /** Takes back the last settled write; false where there is none. */
  undoLast: () => boolean
  read: (id: string) => void
  /** Discards an unsent draft and offers Undo, which saves its content again; false where it was not discarded. */
  discard: (draft: SavedDraft) => Promise<boolean>
  task: ((row: ConversationRow) => Promise<void>) | undefined
  /** Sets where a sender's mail goes, and offers Undo back to `previous`. */
  route: (address: string, route: Route, previous: Sender['route']) => Promise<void>
  showImages: (address: string) => Promise<void>
}

export function useWrites(
  source: MailSource,
  createTask: ((row: ConversationRow) => Promise<MailTask>) | undefined,
): MailWrites {
  const client = useQueryClient()
  /** Tasks made whose link the source has not taken yet, so a second try makes no second task. */
  const made = useRef(new Map<string, MailTask>())
  const making = useRef(new Set<string>())
  /** The way back from the last write, and how many writes there were: an older one never becomes the last. */
  const last = useRef<(() => Promise<void>) | null>(null)
  const writes = useRef(0)

  const drop = async (id: string): Promise<void> => {
    const lists = {
      queryKey: [MAIL, 'list'],
      predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => !keeps(queryKey[2] as Listing),
    }
    await client.cancelQueries(lists)
    client.setQueriesData<InfiniteData<ConversationPage>>(
      lists,
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.filter((row) => row.id !== id),
          })),
        },
    )
  }

  const setSender = async (
    address: string,
    change: Parameters<MailSource['senders']['set']>[1],
    failed: string,
  ): Promise<void> => {
    try {
      await source.senders.set(address, change)
      await client.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[1] === 'sender' || queryKey[1] === 'conversation',
      })
    } catch {
      notify('error', { message: failed })
    }
  }

  /** The toast of the newest write; it and the key `z` share one way back, which runs once. */
  const offer = (write: number, message: string, back: () => Promise<void>): void => {
    const key = `mail-act-${write}`
    let undone = false
    const revert = async (): Promise<void> => {
      if (undone) return
      undone = true
      if (last.current === revert) last.current = null
      notify.dismiss(key)
      try {
        await back()
      } catch {
        notify('error', { message: 'Could not undo' })
      }
    }
    if (write === writes.current) last.current = revert
    notify('success', { message, key, undo: { revert } })
  }

  const refreshDrafts = (): Promise<void> =>
    client.invalidateQueries({ queryKey: [MAIL, 'drafts'] })

  return {
    discard: async (draft) => {
      writes.current += 1
      const write = writes.current
      last.current = null
      // What an open composer has not saved yet goes first, and Undo brings that back too.
      const composer = holdDraft(source, draft.id)
      let held: SavedDraft
      try {
        await composer?.written
        held = await source.draft.get(draft.id)
        await source.draft.discard(draft.id)
      } catch {
        composer?.release()
        notify('error', { message: 'Draft not discarded' })
        return false
      }
      offer(write, 'Draft discarded', async () => {
        const { id: _id, version: _version, updatedAt: _updatedAt, ...content } = held
        const saved = await source.draft.save(content)
        const message = lostNotice(content, saved)
        if (message !== undefined) notify('error', { message })
        await refreshDrafts()
      })
      // The list reads again on its own: the pane must not wait for that.
      void refreshDrafts()
      return true
    },

    settle: async (row, change, toast, { leaves, onUndone }) => {
      writes.current += 1
      const write = writes.current
      last.current = null
      try {
        if (leaves) await drop(row.id)
        const { undo } =
          'type' in change
            ? await source.act([row.id], change, newKey())
            : await source.classify([row.id], change, newKey())
        offer(write, toast.done, async () => {
          await source.undo(undo)
          onUndone()
        })
      } catch {
        notify('error', { message: toast.failed })
        await client.invalidateQueries({ queryKey: [MAIL] })
      }
    },

    undoLast: () => {
      const revert = last.current
      if (revert === null) return false
      void revert()
      return true
    },

    read: (id) => {
      // Not the owner's intent, so a failure is not theirs to hear of: the mail stays unread.
      source.act([id], { type: 'read' }, newKey()).catch(() => {})
    },

    task:
      createTask &&
      (async (row) => {
        if (making.current.has(row.id)) return
        making.current.add(row.id)
        try {
          const task = made.current.get(row.id) ?? (await createTask(row))
          made.current.set(row.id, task)
          await source.link(row.id, { kind: 'task', ...task })
          made.current.delete(row.id)
          notify('success', { message: 'Task made' })
        } catch {
          const linkOnly = made.current.has(row.id)
          notify('error', {
            message: linkOnly ? 'Task made, not linked. Try again' : 'Task not made',
          })
        } finally {
          making.current.delete(row.id)
        }
      }),

    route: async (address, route, previous) => {
      const key = `mail-route-${address}`
      const refresh = (): Promise<void> =>
        client.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[1] === 'sender' || queryKey[1] === 'conversation',
        })
      try {
        await source.senders.set(address, { route })
      } catch {
        notify('error', { message: 'Sender not changed' })
        return
      }
      await refresh()
      notify('success', {
        message: `Goes to ${ROUTE[route]}`,
        key,
        undo: {
          revert: async () => {
            notify.dismiss(key)
            try {
              await source.senders.set(address, { route: previous })
              await refresh()
            } catch {
              notify('error', { message: 'Could not undo' })
            }
          },
        },
      })
    },
    showImages: (address) => setSender(address, { images: true }, 'Images not shown'),
  }
}
