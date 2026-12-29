// The one seam of the package: the parts read and write mail through a MailSource and nothing else. Its reading
// rules are written here once and tested once (conformance.ts).

import type {
  Action,
  Address,
  AttachmentUpload,
  Conversation,
  ConversationRow,
  Draft,
  Lane,
  Link,
  MailAccount,
  MailingList,
  OutboxItem,
  SavedDraft,
  Sender,
  State,
} from './types.js'

/**
 * - `invalid`: the call itself is wrong (a limit of 0, a cursor the source did not give out).
 * - `conflict`: the thing moved on (an older draft version, an undo that came too late).
 * - `session-required`: the owner must unlock first; sending, and a source's draft reads, may need a passkey session.
 * - `unsupported`: this source cannot do it at all.
 * - `unavailable`: the source, or what it reads from, did not answer.
 */
export type MailErrorCode =
  | 'not-found'
  | 'invalid'
  | 'conflict'
  | 'session-required'
  | 'unsupported'
  | 'unavailable'

export class MailError extends Error {
  override readonly name = 'MailError'
  readonly code: MailErrorCode
  /** The HTTP status, where the error came over HTTP. */
  readonly status?: number

  constructor(code: MailErrorCode, message: string, status?: number) {
    super(message)
    this.code = code
    if (status !== undefined) this.status = status
  }
}

/** 18 MB: what the attachments of one mail hold together at most, under 25 MB once encoded. */
export const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024

export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200
export const DEFAULT_CONTACTS = 8

export interface ListOptions {
  /**
   * A lane other than people leaves out what is archived, in the trash or spam, unless `query` is set; so do the
   * lane and unread counts.
   */
  lane?: Lane
  state?: State
  /**
   * True lists only conversations holding a mail the owner sent, wherever they lie (archive, trash and spam
   * included), sorted by when the last one left, and fills `ConversationRow.sent`.
   */
  sent?: boolean
  /** An account id; an unknown one matches nothing. */
  account?: string
  /** What the owner typed in the search box; blank matches everything. */
  query?: string
  /** `next` of the page before, with the same filters. */
  cursor?: string
  /** A whole number from 1, default 50; above 200 it is served as 200. */
  limit?: number
}

/** Conversations, not messages, counted under the account filter alone: lane, state and query change nothing. */
export interface Counts {
  lanes: Record<Lane, number>
  states: Record<State, number>
  /** Unread conversations per lane. */
  unread: Record<Lane, number>
}

export interface ConversationPage {
  items: ConversationRow[]
  /** The cursor of the next page, opaque; null on the last one. */
  next: string | null
  counts: Counts
}

/** The token that reverses a write, for `MailSource.undo`. */
export interface Undoable {
  undo: string
}

export interface MailChange {
  /** The conversations that changed; null when anything may have, so read again. */
  ids: string[] | null
}

/**
 * Every method rejects with a MailError and nothing else. A `key` is made by the caller, one per intent: a second
 * call with the same key answers the first result and changes nothing, so a call may be repeated after a lost answer.
 */
export interface MailSource {
  accounts(): Promise<MailAccount[]>
  /** Sorted by `at` descending (`sent.at` in a `sent` listing), then by id ascending. */
  list(options?: ListOptions): Promise<ConversationPage>
  conversation(id: string): Promise<Conversation>

  /**
   * Addresses to write to whose name or address contains `query` (a source may match only the start of a word),
   * ignoring case; blank matches all. Those the owner wrote to come before the others, and none is an own address.
   * `limit` is as in `ListOptions`, default 8.
   */
  contacts(query: string, limit?: number): Promise<Address[]>

  /** All or nothing: one unknown id is `not-found` and changes none. */
  act(ids: readonly string[], action: Action, key: string): Promise<Undoable>
  undo(token: string): Promise<void>
  /** The owner corrects a verdict; it holds from then on, with `setBy` owner. */
  classify(
    ids: readonly string[],
    verdict: { lane?: Lane; state?: State },
    key: string,
  ): Promise<Undoable>

  draft: {
    /**
     * Creates without an id, replaces with one. A save with another `accountId` than the held draft's moves the draft
     * to that account, and answers the account it now has.
     */
    save(draft: Draft): Promise<SavedDraft>
    get(id: string): Promise<SavedDraft>
    discard(id: string): Promise<void>
    /** The unsent drafts, the last changed first; one waiting in the outbox is not among them. */
    list(): Promise<SavedDraft[]>
  }
  /** Both answer the changed draft, whose version has moved. */
  attachment: {
    add(draftId: string, file: AttachmentUpload): Promise<SavedDraft>
    remove(draftId: string, attachmentId: string): Promise<SavedDraft>
  }
  /** Queues that version of the draft; `conflict` when the draft has moved on. */
  send(draftId: string, version: number, key: string): Promise<OutboxItem>
  /**
   * Every send. A `sent` item stays at least until an hour after the `sent` listing names its id in
   * `ConversationRow.sent.outboxIds`, so a page can show the mail until the list holds it, and never twice.
   */
  outbox(): Promise<OutboxItem[]>

  senders: {
    get(address: string): Promise<Sender>
    /** Changes only what is given. */
    set(address: string, change: Partial<Pick<Sender, 'route' | 'images'>>): Promise<Sender>
    /** `undecided`: only new senders without a route, newest first. */
    list(options?: { undecided?: boolean }): Promise<Sender[]>
  }
  lists: {
    get(): Promise<MailingList[]>
    follow(id: string, followed: boolean): Promise<MailingList>
  }

  /** Text for a reply. It saves no draft and sends nothing. */
  suggest(id: string): Promise<{ text: string }>

  /** Both answer the conversation's links after the change. One link per kind and ref. */
  link(id: string, link: Link): Promise<Link[]>
  unlink(id: string, ref: string): Promise<Link[]>

  /** Calls `onChange` after each change, whoever made it; returns the unsubscribe, safe to call twice. */
  watch(onChange: (change: MailChange) => void): () => void
}
