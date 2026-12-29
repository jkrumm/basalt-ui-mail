// What a mail source hands out and takes. Everything here survives JSON, so the same types cross a wire.
// Times are ISO 8601 in UTC, as `Date.prototype.toISOString` writes them, unless a field says otherwise.
//
// Mail is hostile input. Every string that comes from a mail or from a model that read one (subject, snippet,
// names, text, insight) is untrusted: draw it as text, never as markup. The source sanitises `Message.html`;
// this package only frames it and cleans nothing.

export const LANES = ['people', 'reading', 'records', 'noise'] as const
export type Lane = (typeof LANES)[number]

/**
 * Where a conversation lies at the provider. The owner setting the state done archives it; a reply that settles it
 * (an outgoing mail) leaves it where it lies.
 */
export const FOLDERS = ['inbox', 'archive', 'trash', 'spam'] as const
export type Folder = (typeof FOLDERS)[number]

export const STATES = ['new', 'todo', 'waiting', 'snoozed', 'done'] as const
export type State = (typeof STATES)[number]

export interface MailAccount {
  id: string
  address: string
  /** `reauth`: the owner must sign in again. `failing`: the last sync failed. `stale`: no sync for a while. */
  health: 'ok' | 'stale' | 'failing' | 'reauth'
  /** When the last sync finished; null before the first. */
  syncedAt: string | null
  /** A new mail starts from this account. Without one marked, it starts from the first. */
  writeFrom?: boolean
}

export interface Address {
  /** The display name, or null where the mail gave none. */
  name: string | null
  address: string
}

/** What a model read out of the latest inbound mail. Untrusted text. */
export interface Insight {
  /** What the mail asks of the owner. */
  ask: string | null
  summary: string | null
  /** A calendar day, YYYY-MM-DD. */
  due: string | null
  facts: { label: string; value: string }[]
}

/** One conversation as the list draws it. */
export interface ConversationRow {
  id: string
  accountId: string
  subject: string
  /** The opening words of the latest message. */
  snippet: string
  /** Who the row names: the other side, not the owner. */
  from: Address
  /** Messages in the conversation. */
  count: number
  unread: boolean
  starred: boolean
  hasAttachments: boolean
  /** When the latest message arrived or was sent. */
  at: string
  lane: Lane
  folder: Folder
  /** Set in the lane people; null in reading, records and noise, which carry no state. */
  state: State | null
  /** Set while `state` is snoozed. */
  snoozeUntil?: string
  /** Who decided lane and state. */
  setBy: 'rule' | 'model' | 'owner' | 'provider'
  insight: Insight | null
  /** Set on the rows of a `sent` listing and on no other: the owner's last mail in the conversation. */
  sent?: SentMail
}

export interface SentMail {
  /** When the owner's last mail here left. */
  at: string
  /** Who it went to, in To and Cc. */
  to: Address[]
  /** The ids of the outbox items whose mail this conversation holds. */
  outboxIds: string[]
}

export interface Attachment {
  id: string
  /** Not unique: a message may hold two files of one name. */
  name: string
  /** The media type. */
  type: string
  /** Bytes. */
  size: number
  /** Where it downloads from; null where it cannot be. */
  href: string | null
  /** The Content-ID of an inline part. */
  cid?: string
}

export interface Message {
  id: string
  from: Address
  to: Address[]
  cc: Address[]
  at: string
  text: string
  /** Sanitised by the source, or null where the mail has only text. */
  html: string | null
  /** Remote images the source left out of `html`; 0 once the sender's images are allowed. */
  blockedImages: number
  /** Sent by the owner. */
  outgoing: boolean
  /** The quoted parts of `text` as [start, end) offsets in UTF-16 units, ascending, not overlapping. */
  quoted: [start: number, end: number][]
  attachments: Attachment[]
}

/** Something outside the mail that belongs to the conversation. */
export interface Link {
  kind: 'task' | 'document' | 'topic'
  /** The id of the linked thing in the system that holds it. */
  ref: string
  href: string
  /** May be empty; draw `ref` then. */
  title: string
}

export interface Conversation {
  row: ConversationRow
  /** Oldest first. */
  messages: Message[]
  links: Link[]
  /** The newest unsent draft that answers this conversation. */
  draftId: string | null
}

export type Action =
  | { type: 'archive' | 'trash' | 'spam' | 'inbox' | 'read' | 'unread' | 'star' | 'unstar' }
  | { type: 'state'; state: State }
  | { type: 'snooze'; until: string }

export interface Draft {
  /** Absent until the first save. */
  id?: string
  /** Set by the source, raised on every change. */
  version?: number
  accountId: string
  /** The conversation it answers or forwards; null for a new mail. */
  conversationId: string | null
  mode: 'new' | 'reply' | 'replyAll' | 'forward'
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  text: string
  html: string | null
  attachments: Attachment[]
}

/** A draft the source holds. */
export type SavedDraft = Draft & {
  id: string
  version: number
  /** When the source last changed it, as an ISO 8601 time. */
  updatedAt: string
}

export interface AttachmentUpload {
  name: string
  /** The media type. */
  type: string
  bytes: Uint8Array
}

export interface OutboxItem {
  id: string
  /** `unconfirmed`: the outcome is unknown, so it may have been sent; nothing sends it again by itself. */
  status: 'queued' | 'sending' | 'sent' | 'unconfirmed' | 'failed' | 'cancelled'
  /** When it leaves; until then `undo` cancels it. */
  sendAt: string
  /** The draft's recipients in To, and its subject. */
  to: Address[]
  subject: string
  draftId: string
  /** The token for `MailSource.undo`. */
  undo: string
  /** Why it is `failed` or `unconfirmed`, in words for the owner; absent where the source cannot say. */
  reason?: string
}

export interface Sender {
  address: string
  /** Where the owner sends this sender's mail; null while undecided. */
  route: 'todo' | 'reading' | 'records' | 'hidden' | null
  /** Remote images are shown. */
  images: boolean
  /** The first mail came within the last 30 days. */
  isNew: boolean
  /** `route` is null. */
  undecided: boolean
}

export interface MailingList {
  id: string
  name: string
  /** A followed list's mail is in the lane reading, any other's in noise. */
  followed: boolean
  /** Mails in the last 30 days. */
  count30d: number
}

/** A whole mailbox, as a memory source or a conformance harness is filled with. */
export interface MailData {
  accounts: MailAccount[]
  /** In any order. */
  conversations: Conversation[]
  senders: Sender[]
  /** `conversationIds` are the conversations whose mail came through the list. */
  lists: (MailingList & { conversationIds: string[] })[]
  /** The unsent drafts held at the start, the last changed first. */
  drafts?: SavedDraft[]
}
