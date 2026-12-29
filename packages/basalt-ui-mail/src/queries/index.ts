/**
 * What the React parts read from a `MailSource`, as query definitions. One client serves one source, so no key names
 * the source.
 */
import { infiniteQueryOptions, queryOptions, skipToken } from '@tanstack/react-query'
import { MailError } from '../core/source.js'
import type { Counts, ListOptions, MailSource } from '../core/source.js'
import type { OutboxItem, Sender } from '../core/types.js'

export type Listing = Pick<ListOptions, 'lane' | 'state' | 'query' | 'sent' | 'account'>

/** The first part of every key. */
export const MAIL = 'mail'

/** The counts of the last list answer for this account, whichever list it was; without one, of every account. */
export const countsQuery = (account?: string) =>
  queryOptions<Counts>({ queryKey: [MAIL, 'counts', account ?? null], queryFn: skipToken })

export const listQuery = (source: MailSource, listing: Listing) =>
  infiniteQueryOptions({
    queryKey: [MAIL, 'list', listing],
    queryFn: async ({ pageParam, client }) => {
      const page = await source.list({
        ...listing,
        ...(pageParam !== null && { cursor: pageParam }),
      })
      client.setQueryData(countsQuery(listing.account).queryKey, page.counts)
      return page
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  })

export const conversationQuery = (source: MailSource, id: string) =>
  queryOptions({
    queryKey: [MAIL, 'conversation', id],
    queryFn: () => source.conversation(id),
  })

/** The newsletters the owner receives. */
export const listsQuery = (source: MailSource) =>
  queryOptions({ queryKey: [MAIL, 'lists'], queryFn: () => source.lists.get() })

export const accountsQuery = (source: MailSource) =>
  queryOptions({ queryKey: [MAIL, 'accounts'], queryFn: () => source.accounts() })

/** The unsent drafts, the last changed first. */
export const draftsQuery = (source: MailSource) =>
  queryOptions({ queryKey: [MAIL, 'drafts'], queryFn: () => source.draft.list() })

/** Null where the source knows no such sender. */
export const senderQuery = (source: MailSource, address: string) =>
  queryOptions({
    queryKey: [MAIL, 'sender', address],
    queryFn: async (): Promise<Sender | null> => {
      try {
        return await source.senders.get(address)
      } catch (error) {
        if (error instanceof MailError && error.code === 'not-found') return null
        throw error
      }
    },
  })

/** Every send, read in one answer so that a mail's steps follow each other without a gap. */
export const sendsQuery = (source: MailSource) =>
  queryOptions({ queryKey: [MAIL, 'outbox', 'all'], queryFn: () => source.outbox() })

/** The mails still waiting or on their way. */
export const queuedQuery = (source: MailSource) =>
  queryOptions({
    queryKey: [MAIL, 'outbox', 'queued'],
    queryFn: async (): Promise<OutboxItem[]> =>
      (await source.outbox()).filter(
        (item) => item.status === 'queued' || item.status === 'sending',
      ),
  })

/**
 * The mails that did not leave or may not have. Only the last send of a draft counts, and a failed one whose draft
 * was discarded is settled.
 */
export const stuckQuery = (source: MailSource) =>
  queryOptions({
    queryKey: [MAIL, 'outbox'],
    queryFn: async (): Promise<OutboxItem[]> => {
      const last = new Map((await source.outbox()).map((item) => [item.draftId, item]))
      const items = [...last.values()]
      const failed = items.some((item) => item.status === 'failed')
      const held = new Set(failed ? (await source.draft.list()).map((draft) => draft.id) : [])
      return items.filter(
        (item) =>
          item.status === 'unconfirmed' || (item.status === 'failed' && held.has(item.draftId)),
      )
    },
  })
