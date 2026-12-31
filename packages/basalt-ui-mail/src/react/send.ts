/**
 * A queued mail until its outcome is known: waiting with Undo until `sendAt`, sending until the source answers, then
 * sent, failed or unconfirmed. One voice tells it: the card in the composer's place while that is on screen, else one
 * toast. It runs on when the composer is gone, and tracking a mail already tracked only hands it back.
 */
import { notify } from 'basalt-ui'
import { MailError } from '../core/source.js'
import type { MailSource } from '../core/source.js'
import type { Address, OutboxItem } from '../core/types.js'
import { recipientLine } from './text.js'

export type SendOptions = {
  /** Opens the mail's draft: after the toast's Undo, and from Not sent or Not confirmed. */
  onOpenDraft?: ((item: OutboxItem) => void) | undefined
  /** A card is about to draw this send, so no toast comes before it. */
  carded?: boolean | undefined
}

export type SendState = {
  stage: 'waiting' | 'sending' | 'sent' | 'failed' | 'unconfirmed' | 'cancelled'
  reason?: string | undefined
  /** When the outcome became known here. */
  endedAt?: number | undefined
}

/** A tracked mail, as a card draws it. */
export type TrackedSend = {
  item: OutboxItem
  /** Who it goes to, short. */
  to: string | undefined
  read: () => SendState
  subscribe: (onChange: () => void) => () => void
  /** Takes the mail back; a refusal is told by a toast. */
  undo: () => Promise<void>
  /**
   * A card draws the send from now on: its toast goes. The returned call says the card left, and the toast takes over
   * from where the send stands, unless it has ended. `reopen` opens the draft where the card stands.
   */
  show: (reopen: () => void) => () => void
}

const FIRST_LOOK_MS = 2000
const LONGEST_LOOK_MS = 15_000

/** Each tracked mail, per source. */
const tracked = new WeakMap<MailSource, Map<string, TrackedSend>>()

const endings = new WeakMap<MailSource, Set<() => void>>()

/** Calls `onEnd` when a tracked mail ends, which a source may tell no watcher; returns the unsubscribe. */
export function watchSends(source: MailSource, onEnd: () => void): () => void {
  const listeners = endings.get(source) ?? new Set<() => void>()
  endings.set(source, listeners)
  listeners.add(onEnd)
  return () => {
    listeners.delete(onEnd)
  }
}

/** Everyone a draft goes to, per source: an outbox item names its `to` alone. */
const addressed = new WeakMap<MailSource, Map<string, readonly Address[]>>()

/** Told before the draft is sent, so whoever tracks the mail first names them all. */
export function rememberRecipients(
  source: MailSource,
  draftId: string,
  recipients: readonly Address[],
): void {
  const drafts = addressed.get(source) ?? new Map<string, readonly Address[]>()
  addressed.set(source, drafts)
  drafts.set(draftId, recipients)
}

/** The card on screen for each draft whose mail did not leave. */
const stuckCards = new WeakMap<MailSource, Map<string, () => void>>()

/** Opens a draft in the place of its card, where one says the mail did not leave; false where none does. */
export function reopenCard(source: MailSource, draftId: string): boolean {
  const reopen = stuckCards.get(source)?.get(draftId)
  reopen?.()
  return reopen !== undefined
}

/** The sends a card draws right now, per source: the list leaves their lines out. */
const onCards = new WeakMap<MailSource, ReadonlySet<string>>()
const cardListeners = new WeakMap<MailSource, Set<() => void>>()
const NO_CARDS: ReadonlySet<string> = new Set()

export const cardedSends = (source: MailSource): ReadonlySet<string> =>
  onCards.get(source) ?? NO_CARDS

export function watchCards(source: MailSource, onChange: () => void): () => void {
  const listeners = cardListeners.get(source) ?? new Set<() => void>()
  cardListeners.set(source, listeners)
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

function setCarded(source: MailSource, id: string, carded: boolean): void {
  const next = new Set(cardedSends(source))
  if (carded) next.add(id)
  else next.delete(id)
  onCards.set(source, next)
  for (const listener of cardListeners.get(source) ?? []) listener()
}

/** Takes back a tracked mail, as its toast's Undo does. */
export function undoSend(source: MailSource, id: string): void {
  void tracked.get(source)?.get(id)?.undo()
}

export function trackSend(
  source: MailSource,
  item: OutboxItem,
  { onOpenDraft, carded = false }: SendOptions = {},
): TrackedSend {
  const known = tracked.get(source) ?? new Map<string, TrackedSend>()
  tracked.set(source, known)
  const already = known.get(item.id)
  if (already !== undefined) return already

  let shown = carded
  // A dismissed toast's key is not used again: the toast host may still be closing it.
  let round = 0
  let toast = `mail-send-${item.id}`
  const listeners = new Set<() => void>()
  const line = recipientLine(addressed.get(source)?.get(item.draftId) ?? item.to)
  const to = line === undefined ? '' : ` to ${line}`
  const timers: ReturnType<typeof setTimeout>[] = []
  let unwatch: (() => void) | undefined
  let ended = false
  let undoing = false
  const leftMs = (): number => Math.max(0, Date.parse(item.sendAt) - Date.now())
  let state: SendState = { stage: leftMs() > 0 ? 'waiting' : 'sending' }
  const become = (next: SendState): void => {
    state = next
    for (const listener of listeners) listener()
  }

  const open = onOpenDraft && { label: 'Open draft', run: () => onOpenDraft(item) }

  const end = (outcome: OutboxItem['status'], reason?: string): void => {
    if (ended) return
    ended = true
    for (const timer of timers) clearTimeout(timer)
    unwatch?.()
    become({ stage: outcome === 'queued' ? 'sending' : outcome, reason, endedAt: Date.now() })
    for (const listener of endings.get(source) ?? []) listener()
    if (shown) return
    // A keyed notify replaces the open Sending toast in place, Undo and timer included: only a cancelled mail closes it.
    if (outcome === 'sent') {
      notify('success', { key: toast, message: `Sent${to}` })
      return
    }
    if (outcome !== 'failed' && outcome !== 'unconfirmed') {
      notify.dismiss(toast)
      return
    }
    const failed = outcome === 'failed'
    notify(failed ? 'error' : 'warning', {
      key: toast,
      title: failed
        ? `Not sent${to}`
        : `Not confirmed${line === undefined ? '' : `: mail to ${line}`}`,
      message: reason ?? (failed ? 'The mail did not go out' : 'The mail may have left'),
      autoClose: false,
      ...(open && { action: open }),
    })
  }

  const settle = (found: OutboxItem): void => {
    if (found.status !== 'queued' && found.status !== 'sending') end(found.status, found.reason)
  }

  const read = async (): Promise<void> => {
    try {
      const found = (await source.outbox()).find((entry) => entry.id === item.id)
      if (found !== undefined) settle(found)
    } catch {
      // An unread outbox says nothing about the mail: it stays Sending until a later look reads it.
    }
  }

  const sendingToast = (revert?: () => void): void => {
    if (shown) return
    notify('info', {
      key: toast,
      message: `Sending${to}`,
      autoClose: false,
      ...(revert && { undo: { revert, windowMs: leftMs() } }),
    })
  }

  const undo = async (): Promise<void> => {
    if (ended || undoing) return
    undoing = true
    try {
      await source.undo(item.undo)
      // A card reopens the draft in its own place.
      const carded = shown
      end('cancelled')
      if (!carded) onOpenDraft?.(item)
    } catch (error) {
      const gone = error instanceof MailError && error.code === 'conflict'
      notify('error', { message: gone ? 'Already sent' : 'Could not undo' })
      // The toast closed with its Undo: it is offered again while the mail still waits.
      if (!ended) sendingToast(!gone && leftMs() > 0 ? () => void undo() : undefined)
    } finally {
      undoing = false
    }
  }

  /** A source may tell no watcher that the mail left, so it is also asked, less often the longer it takes. */
  const look = (waitMs: number): void => {
    timers.push(
      setTimeout(() => {
        void (async () => {
          await read()
          if (!ended) look(Math.min(waitMs * 2, LONGEST_LOOK_MS))
        })()
      }, waitMs),
    )
  }

  /** The toast of a send still under way, as it stands now. */
  const speak = (): void => sendingToast(leftMs() > 0 ? () => void undo() : undefined)

  const send: TrackedSend = {
    item,
    to: line,
    read: () => state,
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
    undo,
    show: (reopen) => {
      shown = true
      setCarded(source, item.id, true)
      const cards = stuckCards.get(source) ?? new Map<string, () => void>()
      stuckCards.set(source, cards)
      const offer = (): void => {
        if (state.stage === 'failed' || state.stage === 'unconfirmed')
          cards.set(item.draftId, reopen)
      }
      offer()
      listeners.add(offer)
      notify.dismiss(toast)
      round += 1
      toast = `mail-send-${item.id}-${round}`
      return () => {
        shown = false
        setCarded(source, item.id, false)
        listeners.delete(offer)
        if (cards.get(item.draftId) === reopen) cards.delete(item.draftId)
        // An effect run again takes the card back within the same tick.
        setTimeout(() => {
          if (!shown && !ended) speak()
        }, 0)
      }
    },
  }
  known.set(item.id, send)
  settle(item)
  if (ended) return send
  speak()
  timers.push(
    setTimeout(() => {
      if (ended) return
      become({ stage: 'sending' })
      sendingToast()
      unwatch = source.watch(() => void read())
      look(FIRST_LOOK_MS)
    }, leftMs()),
  )
  return send
}
