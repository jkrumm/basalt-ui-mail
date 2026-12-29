// The TypeBox schemas of every query, body and answer of the routes: the OpenAPI contract, and what a body is
// checked against. The assertions at the end keep them equal to the types of the core.

import { t } from 'elysia'
import type { Static } from 'typebox'
import { FOLDERS, LANES, STATES } from '../core/index.js'
import type {
  Action,
  Address,
  Attachment,
  Conversation,
  ConversationPage,
  ConversationRow,
  Draft,
  Insight,
  Link,
  MailAccount,
  MailingList,
  Message,
  OutboxItem,
  SavedDraft,
  Sender,
} from '../core/index.js'

const literals = <const T extends readonly string[]>(values: T) =>
  t.Unsafe<T[number]>({ type: 'string', enum: [...values] })

const nullable = <S extends ReturnType<typeof t.String>>(schema: S) => t.Union([schema, t.Null()])

const text = () => t.String()

const Lane = literals(LANES)
const State = literals(STATES)
const Id = t.Object({ id: text() })

export const Problem = t.Object(
  { type: text(), title: text(), status: t.Integer(), detail: text() },
  { title: 'Problem' },
)

export const AccountSchema = t.Object({
  id: text(),
  address: text(),
  health: literals(['ok', 'stale', 'failing', 'reauth']),
  syncedAt: nullable(text()),
  writeFrom: t.Optional(t.Boolean()),
})

export const AddressSchema = t.Object({ name: nullable(text()), address: text() })

export const InsightSchema = t.Object({
  ask: nullable(text()),
  summary: nullable(text()),
  due: nullable(text()),
  facts: t.Array(t.Object({ label: text(), value: text() })),
})

export const RowSchema = t.Object({
  id: text(),
  accountId: text(),
  subject: text(),
  snippet: text(),
  from: AddressSchema,
  count: t.Integer(),
  unread: t.Boolean(),
  starred: t.Boolean(),
  hasAttachments: t.Boolean(),
  at: text(),
  lane: Lane,
  folder: literals(FOLDERS),
  state: t.Union([State, t.Null()]),
  snoozeUntil: t.Optional(text()),
  setBy: literals(['rule', 'model', 'owner', 'provider']),
  insight: t.Union([InsightSchema, t.Null()]),
  sent: t.Optional(
    t.Object({ at: text(), to: t.Array(AddressSchema), outboxIds: t.Array(text()) }),
  ),
})

export const AttachmentSchema = t.Object({
  id: text(),
  name: text(),
  type: text(),
  size: t.Integer(),
  href: nullable(text()),
  cid: t.Optional(text()),
})

export const MessageSchema = t.Object({
  id: text(),
  from: AddressSchema,
  to: t.Array(AddressSchema),
  cc: t.Array(AddressSchema),
  at: text(),
  text: text(),
  html: nullable(text()),
  blockedImages: t.Integer(),
  outgoing: t.Boolean(),
  quoted: t.Array(t.Tuple([t.Integer(), t.Integer()])),
  attachments: t.Array(AttachmentSchema),
})

export const LinkSchema = t.Object({
  kind: literals(['task', 'document', 'topic']),
  ref: text(),
  href: text(),
  title: text(),
})

export const ConversationSchema = t.Object({
  row: RowSchema,
  messages: t.Array(MessageSchema),
  links: t.Array(LinkSchema),
  draftId: nullable(text()),
})

const draftFields = {
  accountId: text(),
  conversationId: nullable(text()),
  mode: literals(['new', 'reply', 'replyAll', 'forward']),
  to: t.Array(AddressSchema),
  cc: t.Array(AddressSchema),
  bcc: t.Array(AddressSchema),
  subject: text(),
  text: text(),
  html: nullable(text()),
  attachments: t.Array(AttachmentSchema),
}

export const DraftSchema = t.Object({
  id: t.Optional(text()),
  version: t.Optional(t.Integer()),
  ...draftFields,
})

export const SavedDraftSchema = t.Object({
  id: text(),
  version: t.Integer(),
  updatedAt: text(),
  ...draftFields,
})

export const ActionSchema = t.Union([
  t.Object({
    type: literals(['archive', 'trash', 'spam', 'inbox', 'read', 'unread', 'star', 'unstar']),
  }),
  t.Object({ type: t.Literal('state'), state: State }),
  t.Object({ type: t.Literal('snooze'), until: text() }),
])

export const OutboxSchema = t.Object({
  id: text(),
  status: literals(['queued', 'sending', 'sent', 'unconfirmed', 'failed', 'cancelled']),
  sendAt: text(),
  to: t.Array(AddressSchema),
  subject: text(),
  draftId: text(),
  undo: text(),
  reason: t.Optional(text()),
})

const Route = t.Union([literals(['todo', 'reading', 'records', 'hidden']), t.Null()])

export const SenderSchema = t.Object({
  address: text(),
  route: Route,
  images: t.Boolean(),
  isNew: t.Boolean(),
  undecided: t.Boolean(),
})

export const ListSchema = t.Object({
  id: text(),
  name: text(),
  followed: t.Boolean(),
  count30d: t.Integer(),
})

const Lanes = t.Object({
  people: t.Integer(),
  reading: t.Integer(),
  records: t.Integer(),
  noise: t.Integer(),
})

export const PageSchema = t.Object({
  items: t.Array(RowSchema),
  next: nullable(text()),
  counts: t.Object({
    lanes: Lanes,
    states: t.Object({
      new: t.Integer(),
      todo: t.Integer(),
      waiting: t.Integer(),
      snoozed: t.Integer(),
      done: t.Integer(),
    }),
    unread: Lanes,
  }),
})

export const UndoableSchema = t.Object({ undo: text() })
export const SuggestionSchema = t.Object({ text: text() })

export const ListQuery = t.Object({
  lane: t.Optional(Lane),
  state: t.Optional(State),
  account: t.Optional(text()),
  query: t.Optional(text()),
  sent: t.Optional(text()),
  cursor: t.Optional(text()),
  limit: t.Optional(text()),
})
export const IdQuery = Id
export const AddressQuery = t.Object({ address: text() })
export const SendersQuery = t.Object({ undecided: t.Optional(text()) })
export const ContactsQuery = t.Object({ query: t.Optional(text()), limit: t.Optional(text()) })
export const UploadQuery = t.Object({ draftId: text(), name: text(), type: text() })

export const ActBody = t.Object({ ids: t.Array(text()), action: ActionSchema, key: text() })
export const ClassifyBody = t.Object({
  ids: t.Array(text()),
  verdict: t.Object({ lane: t.Optional(Lane), state: t.Optional(State) }),
  key: text(),
})
export const UndoBody = t.Object({ token: text() })
export const SendBody = t.Object({ draftId: text(), version: t.Integer(), key: text() })
export const SuggestBody = Id
export const DiscardBody = Id
export const LinkBody = t.Object({ id: text(), link: LinkSchema })
export const UnlinkBody = t.Object({ id: text(), ref: text() })
export const RemoveAttachmentBody = t.Object({ draftId: text(), attachmentId: text() })
export const SenderBody = t.Object({
  address: text(),
  route: t.Optional(Route),
  images: t.Optional(t.Boolean()),
})
export const FollowBody = t.Object({ id: text(), followed: t.Boolean() })

type Keys<T> = T extends unknown ? keyof T : never
/** True when a schema and a type accept each other and name the same fields. */
type Mirrors<S, T> = [S] extends [T]
  ? [T] extends [S]
    ? [Keys<S>] extends [Keys<T>]
      ? [Keys<T>] extends [Keys<S>]
        ? true
        : false
      : false
    : false
  : false
type All<T extends true[]> = T

/** Fails to compile when a type of the core gains, loses or changes a field its schema does not. */
export type SchemasMirrorTypes = All<
  [
    Mirrors<Static<typeof AccountSchema>, MailAccount>,
    Mirrors<Static<typeof AddressSchema>, Address>,
    Mirrors<Static<typeof InsightSchema>, Insight>,
    Mirrors<Static<typeof RowSchema>, ConversationRow>,
    Mirrors<Static<typeof AttachmentSchema>, Attachment>,
    Mirrors<Static<typeof MessageSchema>, Message>,
    Mirrors<Static<typeof LinkSchema>, Link>,
    Mirrors<Static<typeof ConversationSchema>, Conversation>,
    Mirrors<Static<typeof DraftSchema>, Draft>,
    Mirrors<Static<typeof SavedDraftSchema>, SavedDraft>,
    Mirrors<Static<typeof ActionSchema>, Action>,
    Mirrors<Static<typeof OutboxSchema>, OutboxItem>,
    Mirrors<Static<typeof SenderSchema>, Sender>,
    Mirrors<Static<typeof ListSchema>, MailingList>,
    Mirrors<Static<typeof PageSchema>, ConversationPage>,
  ]
>
