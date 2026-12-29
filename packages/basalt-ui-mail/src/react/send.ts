/**
 * A queued mail until its outcome is known, told by one toast: `Sending to …` with Undo until `sendAt`, the same
 * without Undo until the source answers, then `Sent to …`, or Not sent or Not confirmed until dismissed. It runs on
 * when the composer is gone, and tracking a mail already tracked does nothing.
 */
import { notify } from 'basalt-ui'
import { MailError } from '../core/source.js'
import type { MailSource } from '../core/source.js'
import type { Address, OutboxItem } from '../core/types.js'
import { recipientLine } from './text.js'

export type SendOptions = {
  /** Opens the mail's draft: after Undo, and from Not sent or Not confirmed. */
  onOpenDraft?: ((item: OutboxItem) => void) | undefined
}

const FIRST_LOOK_MS = 2000
const LONGEST_LOOK_MS = 15_000

/** The Undo of each tracked mail, per source. */
const tracked = new WeakMap<MailSource, Map<string, () => Promise<void>>>()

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

/** Takes back a tracked mail, as its toast's Undo does. */
export function undoSend(source: MailSource, id: string): void {
  void tracked.get(source)?.get(id)?.()
}

export function trackSend(
  source: MailSource,
  item: OutboxItem,
  { onOpenDraft }: SendOptions = {},
): void {
  const known = tracked.get(source) ?? new Map<string, () => Promise<void>>()
  tracked.set(source, known)
  if (known.has(item.id)) return

  const toast = `mail-send-${item.id}`
  const line = recipientLine(addressed.get(source)?.get(item.draftId) ?? item.to)
  const to = line === undefined ? '' : ` to ${line}`
  const timers: ReturnType<typeof setTimeout>[] = []
  let unwatch: (() => void) | undefined
  let ended = false
  let undoing = false

  const open = onOpenDraft && { label: 'Open draft', run: () => onOpenDraft(item) }

  const end = (outcome: OutboxItem['status'], reason?: string): void => {
    if (ended) return
    ended = true
    for (const timer of timers) clearTimeout(timer)
    unwatch?.()
    for (const listener of endings.get(source) ?? []) listener()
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

  const leftMs = (): number => Math.max(0, Date.parse(item.sendAt) - Date.now())

  const sendingToast = (revert?: () => void): void => {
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
      end('cancelled')
      onOpenDraft?.(item)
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

  known.set(item.id, undo)
  settle(item)
  if (ended) return
  sendingToast(leftMs() > 0 ? () => void undo() : undefined)
  timers.push(
    setTimeout(() => {
      if (ended) return
      sendingToast()
      unwatch = source.watch(() => void read())
      look(FIRST_LOOK_MS)
    }, leftMs()),
  )
}
