/**
 * A queued mail until its outcome is known: the Sending toast with Undo until `sendAt`, then `outbox()` at each watch
 * change and once 2 s later. It runs on when the composer is gone, so Undo, Not sent and Not confirmed still reach
 * the owner.
 */
import { notify } from 'basalt-ui'
import { MailError } from '../core/source.js'
import type { MailSource } from '../core/source.js'
import type { OutboxItem } from '../core/types.js'

export type SendOutcome = 'sent' | 'unconfirmed' | 'failed' | 'cancelled'

const SECOND_LOOK_MS = 2000

export function trackSend(
  source: MailSource,
  item: OutboxItem,
  onEnd: (outcome: SendOutcome) => void,
): void {
  const toast = `mail-send-${item.id}`
  const timers: ReturnType<typeof setTimeout>[] = []
  let unwatch: (() => void) | undefined
  let ended = false

  const end = (outcome: SendOutcome): void => {
    if (ended) return
    ended = true
    for (const timer of timers) clearTimeout(timer)
    unwatch?.()
    notify.dismiss(toast)
    if (outcome === 'failed') notify('error', { key: toast, message: 'Not sent', autoClose: false })
    if (outcome === 'unconfirmed') {
      notify('warning', { key: toast, message: 'Not confirmed', autoClose: false })
    }
    onEnd(outcome)
  }

  const settle = (found: OutboxItem): void => {
    if (found.status !== 'queued' && found.status !== 'sending') end(found.status)
  }

  const read = async (): Promise<void> => {
    try {
      const found = (await source.outbox()).find((entry) => entry.id === item.id)
      if (found !== undefined) settle(found)
    } catch {
      // An unread outbox says nothing about the mail: it stays Sending until a later change reads it.
    }
  }

  const leftMs = (): number => Math.max(0, Date.parse(item.sendAt) - Date.now())

  const offer = (revert: () => void): void => {
    notify('info', {
      key: toast,
      message: 'Sending',
      autoClose: false,
      undo: { revert, windowMs: leftMs() },
    })
  }

  const undo = async (): Promise<void> => {
    try {
      await source.undo(item.undo)
      end('cancelled')
    } catch (error) {
      const gone = error instanceof MailError && error.code === 'conflict'
      notify('error', { message: gone ? 'Already sent' : 'Could not undo' })
      // The toast closed with its Undo: it is offered again while the mail still waits.
      if (!gone && leftMs() > 0) offer(() => void undo())
    }
  }

  settle(item)
  if (ended) return
  if (leftMs() > 0) offer(() => void undo())
  timers.push(
    setTimeout(() => {
      if (ended) return
      notify.dismiss(toast)
      unwatch = source.watch(() => void read())
      timers.push(setTimeout(() => void read(), SECOND_LOOK_MS))
    }, leftMs()),
  )
}
