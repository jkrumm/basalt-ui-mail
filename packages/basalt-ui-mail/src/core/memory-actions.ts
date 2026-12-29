// The write rules of the memory source. Nothing runs by itself: what has come due (a snooze, a queued send) is
// applied at the start of the next call.

import { DEFAULT_CONTACTS, MAX_ATTACHMENT_BYTES, MAX_LIMIT, MailError } from './source.js'
import type { MailChange, MailSource } from './source.js'
import { snippetOf } from './snippet.js'
import type {
  Action,
  Address,
  Conversation,
  ConversationRow,
  Lane,
  MailData,
  Message,
  OutboxItem,
  SavedDraft,
  Sender,
  State,
} from './types.js'

const SEND_DELAY = 10_000
const REASONS = {
  failed: 'The mail server refused the recipient',
  unconfirmed: 'The mail server did not answer',
}
const SNIPPET = 120
const SUGGESTION = 'Thank you for your mail. I will look at it and get back to you this week.'

/** A mail for `deliver`, with what a conversation it starts needs. */
export type DeliveredMessage = Message & {
  conversationId: string
  accountId: string
  subject: string
}

/** What triage says about a delivered mail. */
export interface Verdict {
  lane: Lane
  state: Exclude<State, 'snoozed'> | null
}

/** What the memory source does beyond MailSource, for demos and tests. */
export interface MemoryControls {
  /** A mail arrives, or one sent from another client. A message id seen before changes nothing. */
  deliver(message: DeliveredMessage, verdict: Verdict): void
}

export type SendEnd = Extract<OutboxItem['status'], 'sent' | 'failed' | 'unconfirmed'>

export interface MemoryState {
  /** The source's own copy, changed in place. */
  data: MailData
  now: () => number
  session: () => boolean
  outcome: SendEnd
}

type Writes = Omit<MailSource, 'accounts' | 'list' | 'conversation'> & MemoryControls

export type MemoryWrites = Writes & {
  /** Applies what has come due. */
  tick(): void
  /** The newest unsent draft of a conversation, else what its data names. */
  draftId(conversation: Conversation): string | null
  /** The ids of the outbox items whose mail went into a conversation. */
  sentBy(conversationId: string): string[]
}

// Every supported runtime has it, but the core is typed without DOM and Node.
export const { structuredClone: clone } = globalThis as unknown as {
  structuredClone: <T>(value: T) => T
}

/** The fields of a row an undo puts back: the verdict, and the flags. */
const DECISION = ['lane', 'folder', 'state', 'setBy', 'snoozeUntil'] as const
const FLAGS = ['unread', 'starred'] as const

function hasState(lane: Lane): boolean {
  return lane === 'people'
}

export function pageSize(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new MailError('invalid', `a limit is a whole number from 1, not ${limit}`)
  }
  return Math.min(limit, MAX_LIMIT)
}

/** Done archives what is in the inbox, any other state brings the conversation back to it. */
function follow(row: ConversationRow, state: State): void {
  if (state !== 'done') row.folder = 'inbox'
  else if (row.folder === 'inbox') row.folder = 'archive'
}

function checkSize(bytes: number): void {
  if (bytes > MAX_ATTACHMENT_BYTES) {
    throw new MailError('invalid', 'the attachments of a mail hold at most 18 MB together')
  }
}

/** Sets the state where the lane carries one; a snooze ends with any other state. */
function setState(row: ConversationRow, state: State | null): void {
  row.state = hasState(row.lane) ? (state ?? 'new') : null
  if (row.state !== 'snoozed') delete row.snoozeUntil
}

function replyState(text: string): State {
  return text.includes('?') ? 'waiting' : 'done'
}

function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

export function createMemoryWrites({ data, now, session, outcome }: MemoryState): MemoryWrites {
  const listeners = new Set<{ onChange: (change: MailChange) => void }>()
  /** The state a snoozed conversation returns to. */
  const before = new Map<string, State>()
  /** Which write last decided a conversation's lane and state. */
  const decided = new Map<string, number>()
  /** The answer of each keyed write. */
  const answers = new Map<string, unknown>()
  const undos = new Map<string, () => void>()
  // Held oldest first, as `keep` leaves them: the data names the newest first.
  const drafts = new Map<string, SavedDraft>(
    (data.drafts ?? []).toReversed().map((draft) => [draft.id, draft]),
  )
  /** `left`: the conversation a sent mail went into. */
  const outbox: { item: OutboxItem; draft: SavedDraft; left?: string }[] = []
  let serial = 0

  const nextId = (kind: string): string => `${kind}-m${++serial}`

  const report = (changed: string[] | null): void => {
    for (const { onChange } of listeners) {
      try {
        onChange({ ids: changed === null ? null : [...changed] })
      } catch {
        // A listener's failure is not the write's.
      }
    }
  }

  const find = (id: string): Conversation => {
    const found = data.conversations.find((item) => item.row.id === id)
    if (found === undefined) throw new MailError('not-found', `no conversation ${id}`)
    return found
  }

  /** Appends a mail and brings the row up to it; the caller decides lane and state. */
  const append = (conversation: Conversation, message: Message): void => {
    const { row, messages } = conversation
    messages.push(message)
    row.count += 1
    row.hasAttachments ||= message.attachments.length > 0
    if (Date.parse(message.at) >= Date.parse(row.at)) {
      row.at = message.at
      row.snippet = snippetOf(message, SNIPPET)
    }
    row.unread = !message.outgoing
  }

  const start = (
    id: string,
    accountId: string,
    subject: string,
    message: Message,
    lane: Lane,
  ): Conversation => {
    const conversation: Conversation = {
      row: {
        id,
        accountId,
        subject,
        snippet: '',
        from: (message.outgoing ? message.to[0] : undefined) ?? message.from,
        count: 0,
        unread: false,
        starred: false,
        hasAttachments: false,
        at: message.at,
        lane,
        folder: 'inbox',
        state: hasState(lane) ? 'new' : null,
        setBy: 'rule',
        insight: null,
      },
      messages: [],
      links: [],
      draftId: null,
    }
    data.conversations.push(conversation)
    return conversation
  }

  const leave = (draft: SavedDraft, at: string): string => {
    const account = data.accounts.find((item) => item.id === draft.accountId)
    const message: Message = {
      id: nextId('message'),
      from: { name: null, address: account?.address ?? '' },
      to: draft.to,
      cc: draft.cc,
      at,
      text: draft.text,
      html: draft.html,
      blockedImages: 0,
      outgoing: true,
      quoted: [],
      attachments: draft.attachments,
    }
    const conversation =
      data.conversations.find((item) => item.row.id === draft.conversationId) ??
      start(nextId('conversation'), draft.accountId, draft.subject, message, 'people')
    append(conversation, message)
    setState(conversation.row, replyState(draft.text))
    decided.delete(conversation.row.id)
    return conversation.row.id
  }

  const tick = (): void => {
    const time = now()
    const changed: string[] = []
    for (const { row } of data.conversations) {
      if (row.state !== 'snoozed' || row.snoozeUntil === undefined) continue
      if (Date.parse(row.snoozeUntil) > time) continue
      // Data that arrived snoozed names no earlier state.
      setState(row, before.get(row.id) ?? 'todo')
      // What was done before the snooze is archived again.
      if (row.state !== null) follow(row, row.state)
      changed.push(row.id)
    }
    /** A draft that is no conversation's yet stayed behind: anything may have changed. */
    let loose = false
    for (const entry of outbox) {
      const { item, draft } = entry
      if (item.status !== 'queued' || Date.parse(item.sendAt) > time) continue
      item.status = outcome
      if (outcome !== 'sent') item.reason = REASONS[outcome]
      if (outcome === 'sent') {
        drafts.delete(draft.id)
        entry.left = leave(draft, item.sendAt)
        changed.push(entry.left)
      } else if (draft.conversationId === null) loose = true
      else changed.push(draft.conversationId)
    }
    if (loose) report(null)
    else if (changed.length > 0) report(changed)
  }

  /** Runs a keyed write once; a repeat answers the first result. */
  const once = <T>(key: string, write: () => T): T => {
    if (!answers.has(key)) answers.set(key, write())
    return answers.get(key) as T
  }

  const token = (reverse: () => void): string => {
    const id = nextId('undo')
    undos.set(id, reverse)
    return id
  }

  /** Changes every named row or none, and answers an undo of what no later write has changed since. */
  const change = (
    ids: readonly string[],
    apply: (row: ConversationRow) => void,
    verdict = false,
  ): { undo: string } => {
    const rows = [...new Set(ids)].map((id) => find(id).row)
    const restores = rows.map((row) => {
      const old = { ...row }
      const oldBefore = before.get(row.id)
      const oldStamp = decided.get(row.id)
      apply(row)
      const next = { ...row }
      const stamp =
        verdict || DECISION.some((field) => old[field] !== next[field]) ? ++serial : undefined
      if (stamp !== undefined) decided.set(row.id, stamp)

      const restore = (field: (typeof DECISION)[number] | (typeof FLAGS)[number]): void => {
        if (old[field] === undefined) delete row[field]
        else Object.assign(row, { [field]: old[field] })
      }
      return (): void => {
        for (const field of FLAGS) {
          if (old[field] !== next[field] && row[field] === next[field]) restore(field)
        }
        // Lane, state and who decided them are one verdict: a later one stands.
        if (stamp === undefined || decided.get(row.id) !== stamp) return
        for (const field of DECISION) restore(field)
        if (oldStamp === undefined) decided.delete(row.id)
        else decided.set(row.id, oldStamp)
        if (oldBefore !== undefined) before.set(row.id, oldBefore)
      }
    })
    const changed = rows.map((row) => row.id)
    let undone = false
    const undo = token(() => {
      if (undone) return
      undone = true
      for (const restore of restores) restore()
      report(changed)
    })
    report(changed)
    return { undo }
  }

  const applier = (action: Action): ((row: ConversationRow) => void) => {
    const decide = (row: ConversationRow, state: State): void => {
      if (row.state === null || row.state === state) return
      setState(row, state)
      row.setBy = 'owner'
    }
    switch (action.type) {
      case 'archive':
      case 'trash':
      case 'spam': {
        const { type } = action
        return (row) => {
          row.folder = type
          decide(row, 'done')
        }
      }
      case 'inbox':
        return (row) => {
          row.folder = 'inbox'
          decide(row, 'new')
        }
      case 'read':
      case 'unread':
        return (row) => {
          row.unread = action.type === 'unread'
        }
      case 'star':
      case 'unstar':
        return (row) => {
          row.starred = action.type === 'star'
        }
      case 'state':
        if (action.state === 'snoozed') {
          throw new MailError('invalid', 'snoozing needs a time: use the snooze action')
        }
        return (row) => {
          if (row.state === null) return
          decide(row, action.state)
          follow(row, action.state)
        }
      case 'snooze': {
        const until = Date.parse(action.until)
        if (Number.isNaN(until) || until <= now()) {
          throw new MailError('invalid', `a snooze ends in the future, not at ${action.until}`)
        }
        return (row) => {
          if (row.state === null) return
          if (row.state !== 'snoozed') before.set(row.id, row.state)
          row.folder = 'inbox'
          row.state = 'snoozed'
          row.snoozeUntil = new Date(until).toISOString()
          row.setBy = 'owner'
        }
      }
    }
  }

  const held = (id: string): SavedDraft => {
    const draft = drafts.get(id)
    if (draft === undefined) throw new MailError('not-found', `no draft ${id}`)
    return draft
  }

  /** A draft that may change: one that waits in the outbox may not. */
  const editable = (id: string): SavedDraft => {
    const draft = held(id)
    if (outbox.some(({ item, draft: queued }) => item.status === 'queued' && queued.id === id)) {
      throw new MailError('conflict', `draft ${id} is about to be sent`)
    }
    return draft
  }

  /** Stores a draft as the newest one and answers a copy. */
  const keep = (draft: Omit<SavedDraft, 'updatedAt'>): SavedDraft => {
    const held = { ...draft, updatedAt: new Date(now()).toISOString() }
    drafts.delete(held.id)
    drafts.set(held.id, held)
    report(held.conversationId === null ? null : [held.conversationId])
    return clone(held)
  }

  const queuedDrafts = (): Set<string> =>
    new Set(outbox.filter(({ item }) => item.status === 'queued').map(({ draft }) => draft.id))

  const draftId = (conversation: Conversation): string | null => {
    const queued = queuedDrafts()
    const newest = [...drafts.values()].findLast(
      (draft) => draft.conversationId === conversation.row.id && !queued.has(draft.id),
    )
    return newest?.id ?? conversation.draftId
  }

  const sender = (address: string): Sender => {
    const found = data.senders.find((item) => sameAddress(item.address, address))
    if (found === undefined) throw new MailError('not-found', `no sender ${address}`)
    return found
  }

  /** When a sender's first mail came; 0 where the data holds none. */
  const firstMail = (address: string): number => {
    const times = data.conversations.flatMap(({ messages }) =>
      messages
        .filter((message) => sameAddress(message.from.address, address))
        .map((message) => Date.parse(message.at)),
    )
    return times.length === 0 ? 0 : times.reduce((a, b) => Math.min(a, b))
  }

  /** Whom the owner wrote to, then who wrote in the lane people; in each group the latest first. */
  const addresses = (): Address[] => {
    const own = new Set(data.accounts.map((account) => account.address.toLowerCase()))
    const written: [at: number, Address][] = []
    const others: [at: number, Address][] = []
    for (const { row, messages } of data.conversations) {
      for (const message of messages) {
        const at = Date.parse(message.at)
        if (message.outgoing) {
          for (const to of [...message.to, ...message.cc]) written.push([at, to])
        } else if (row.lane === 'people') {
          others.push([at, message.from])
        }
      }
    }
    const found = new Map<string, Address>()
    for (const group of [written, others]) {
      for (const [, { name, address }] of group.toSorted(([a], [b]) => b - a)) {
        const id = address.toLowerCase()
        if (own.has(id)) continue
        const known = found.get(id)
        if (known === undefined) found.set(id, { name, address })
        else known.name ??= name
      }
    }
    return [...found.values()]
  }

  const writes: Writes = {
    contacts: async (query, limit = DEFAULT_CONTACTS) => {
      const size = pageSize(limit)
      const wanted = query.trim().toLowerCase()
      return addresses()
        .filter(({ name, address }) =>
          [name ?? '', address].some((part) => part.toLowerCase().includes(wanted)),
        )
        .slice(0, size)
    },

    act: async (ids, action, key) => once(`act:${key}`, () => change(ids, applier(action))),

    classify: async (ids, { lane, state }, key) =>
      once(`classify:${key}`, () => {
        if (lane === undefined && state === undefined) {
          throw new MailError('invalid', 'a verdict names a lane, a state or both')
        }
        if (state === 'snoozed') {
          throw new MailError('invalid', 'snoozing needs a time: use the snooze action')
        }
        const apply = (row: ConversationRow): void => {
          row.lane = lane ?? row.lane
          setState(row, state ?? row.state)
          if (state !== undefined && row.state !== null) follow(row, row.state)
          row.setBy = 'owner'
        }
        return change(ids, apply, true)
      }),

    undo: async (id) => {
      const reverse = undos.get(id)
      if (reverse === undefined) throw new MailError('not-found', `no undo ${id}`)
      reverse()
    },

    draft: {
      save: async (draft) => {
        const old = draft.id === undefined ? undefined : editable(draft.id)
        if (old !== undefined && draft.version !== undefined && draft.version !== old.version) {
          throw new MailError('conflict', `draft ${old.id} is at version ${old.version}`)
        }
        if (draft.conversationId !== null) find(draft.conversationId)
        checkSize(draft.attachments.reduce((sum, item) => sum + item.size, 0))
        return keep({
          ...clone(draft),
          id: old?.id ?? nextId('draft'),
          version: (old?.version ?? 0) + 1,
        })
      },
      get: async (id) => clone(held(id)),
      discard: async (id) => {
        const { conversationId } = editable(id)
        drafts.delete(id)
        report(conversationId === null ? null : [conversationId])
      },
      list: async () => {
        const queued = queuedDrafts()
        return clone([...drafts.values()].filter((draft) => !queued.has(draft.id)).toReversed())
      },
    },

    attachment: {
      add: async (id, { name, type, bytes }) => {
        const draft = editable(id)
        const size = draft.attachments.reduce((sum, item) => sum + item.size, bytes.byteLength)
        checkSize(size)
        const added = { id: nextId('attachment'), name, type, size: bytes.byteLength, href: null }
        return keep({
          ...draft,
          attachments: [...draft.attachments, added],
          version: draft.version + 1,
        })
      },
      remove: async (id, attachmentId) => {
        const draft = editable(id)
        const attachments = draft.attachments.filter((item) => item.id !== attachmentId)
        if (attachments.length === draft.attachments.length) {
          throw new MailError('not-found', `no attachment ${attachmentId}`)
        }
        return keep({ ...draft, attachments, version: draft.version + 1 })
      },
    },

    send: async (id, version, key) => {
      const item = once(`send:${key}`, () => {
        if (!session()) throw new MailError('session-required', 'unlock before sending')
        const draft = editable(id)
        if (draft.version !== version) {
          throw new MailError('conflict', `draft ${id} is at version ${draft.version}`)
        }
        if (draft.to.length + draft.cc.length + draft.bcc.length === 0) {
          throw new MailError('invalid', 'a mail needs a recipient')
        }
        const queued: OutboxItem = {
          id: nextId('outbox'),
          status: 'queued',
          sendAt: new Date(now() + SEND_DELAY).toISOString(),
          to: clone(draft.to),
          subject: draft.subject,
          draftId: id,
          undo: token(() => {
            if (queued.status === 'cancelled') return
            if (queued.status !== 'queued') {
              throw new MailError('conflict', 'the mail has left')
            }
            queued.status = 'cancelled'
            report(null)
          }),
        }
        outbox.push({ item: queued, draft: clone(draft) })
        report(draft.conversationId === null ? null : [draft.conversationId])
        // A repeat answers this first result, whatever became of the item.
        return clone(queued)
      })
      return clone(item)
    },
    outbox: async () => outbox.map(({ item }) => clone(item)),

    senders: {
      get: async (address) => clone(sender(address)),
      set: async (address, { route, images }) => {
        const found = sender(address)
        if (route !== undefined) {
          found.route = route
          found.undecided = route === null
        }
        if (images !== undefined) found.images = images
        report(null)
        return clone(found)
      },
      list: async (options = {}) =>
        data.senders
          .filter((item) => options.undecided !== true || (item.route === null && item.isNew))
          .map((item) => ({ item, at: firstMail(item.address) }))
          .toSorted((a, b) => b.at - a.at || a.item.address.localeCompare(b.item.address))
          .map(({ item }) => clone(item)),
    },

    lists: {
      get: async () =>
        data.lists.map(({ id, name, followed, count30d }) => ({ id, name, followed, count30d })),
      follow: async (id, followed) => {
        const found = data.lists.find((item) => item.id === id)
        if (found === undefined) throw new MailError('not-found', `no list ${id}`)
        const { conversationIds, ...list } = found
        if (found.followed !== followed) {
          found.followed = followed
          for (const { row } of data.conversations) {
            if (!conversationIds.includes(row.id)) continue
            row.lane = followed ? 'reading' : 'noise'
            setState(row, row.state)
            decided.delete(row.id)
          }
          report(conversationIds)
        }
        return clone({ ...list, followed })
      },
    },

    suggest: async (id) => {
      find(id)
      return { text: SUGGESTION }
    },

    link: async (id, link) => {
      const { links } = find(id)
      const at = links.findIndex((item) => item.kind === link.kind && item.ref === link.ref)
      links.splice(at === -1 ? links.length : at, 1, clone(link))
      report([id])
      return clone(links)
    },
    unlink: async (id, ref) => {
      const conversation = find(id)
      const links = conversation.links.filter((item) => item.ref !== ref)
      if (links.length !== conversation.links.length) {
        conversation.links = links
        report([id])
      }
      return clone(links)
    },

    watch: (onChange) => {
      const listener = { onChange }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    deliver: (message, { lane, state }) => {
      const { conversationId, accountId, subject, ...rest } = clone(message)
      const mail: Message = rest
      const known = data.conversations.find((item) => item.row.id === conversationId)
      if (known?.messages.some((item) => item.id === mail.id)) return
      const conversation = known ?? start(conversationId, accountId, subject, mail, lane)
      const { row } = conversation
      const previous = known === undefined ? null : row.state
      append(conversation, mail)
      decided.delete(conversationId)
      // New mail brings a conversation back to the inbox, unless it is spam.
      if (!mail.outgoing && row.folder !== 'spam') row.folder = 'inbox'
      // The owner's lane holds.
      if (row.setBy !== 'owner') row.lane = lane
      if (mail.outgoing) {
        setState(row, replyState(mail.text))
      } else {
        const reopened = previous === 'snoozed' || previous === 'waiting' || previous === 'done'
        setState(row, reopened ? 'todo' : (state ?? previous))
        row.from = mail.from
        if (!data.senders.some((item) => sameAddress(item.address, mail.from.address))) {
          data.senders.push({
            address: mail.from.address,
            route: null,
            images: false,
            isNew: true,
            undecided: true,
          })
        }
      }
      report([conversationId])
    },
  }

  // Every method sees what has come due.
  const ticked = <A extends unknown[], R>(method: (...args: A) => R): ((...args: A) => R) => {
    return (...args) => {
      tick()
      return method(...args)
    }
  }
  const each = <T extends Record<string, (...args: never[]) => unknown>>(group: T): T =>
    Object.fromEntries(Object.entries(group).map(([name, method]) => [name, ticked(method)])) as T

  const { watch, draft, attachment, senders, lists, ...flat } = writes
  return {
    ...each(flat),
    draft: each(draft),
    attachment: each(attachment),
    senders: each(senders),
    lists: each(lists),
    watch,
    tick,
    draftId,
    sentBy: (conversationId) =>
      outbox.filter(({ left }) => left === conversationId).map(({ item }) => item.id),
  }
}
