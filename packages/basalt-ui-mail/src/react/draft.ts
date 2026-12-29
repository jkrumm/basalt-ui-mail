/** What a new draft starts as, per mode. Every string of the mail is untrusted and stays text. */
import type { Address, Conversation, Draft, MailAccount, Message } from '../core/types.js'

export type DraftMode = Draft['mode']

/** The message a draft answers: the last one from the other side, else the latest; a forward takes the latest. */
export function originalOf(mode: DraftMode, conversation: Conversation): Message | undefined {
  const latest = conversation.messages.at(-1)
  if (mode === 'forward') return latest
  return conversation.messages.findLast((message) => !message.outgoing) ?? latest
}

/** What to say where a draft saved again lost attachments; undefined where all came along. */
export function lostNotice(before: Draft, saved: Draft): string | undefined {
  const lost = before.attachments.filter(
    (file) => !saved.attachments.some((entry) => entry.id === file.id),
  )
  if (lost.length === 0) return undefined
  return `Not carried over: ${lost.map((file) => file.name).join(', ')}. Attach again.`
}

function prefixed(prefix: 'Re' | 'Fwd', subject: string): string {
  return new RegExp(`^${prefix}:`, 'i').test(subject.trim()) ? subject : `${prefix}: ${subject}`
}

/** The addresses not yet in `seen`, which takes them. */
function fresh(list: readonly Address[], seen: Set<string>): Address[] {
  return list.filter(({ address }) => {
    const key = address.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function recipientsOf(
  mode: DraftMode,
  conversation: Conversation,
  accounts: readonly MailAccount[],
): { to: Address[]; cc: Address[] } {
  const original = originalOf(mode, conversation)
  if (mode === 'new' || mode === 'forward' || original === undefined) return { to: [], cc: [] }
  // A thread the owner alone wrote in is answered to whom they wrote.
  const to = original.outgoing ? original.to : [original.from]
  if (mode === 'reply') return { to: [...to], cc: [] }
  const seen = new Set(accounts.map((account) => account.address.toLowerCase()))
  const first = original.outgoing ? [] : [original.from]
  return { to: fresh([...first, ...original.to], seen), cc: fresh(original.cc, seen) }
}

/** The account a new mail starts from: the one asked for, else the one the source marks, else the first. */
function writingAccount(accounts: readonly MailAccount[], asked?: string): string {
  const account =
    accounts.find(({ id }) => id === asked) ??
    accounts.find(({ writeFrom }) => writeFrom) ??
    accounts[0]
  return account?.id ?? ''
}

export function freshDraft(
  mode: DraftMode,
  conversation: Conversation | undefined,
  accounts: readonly MailAccount[],
  /** The account a new mail starts from, where the source has it. */
  from?: string,
): Draft {
  const blank: Draft = {
    accountId:
      mode === 'new'
        ? writingAccount(accounts, from)
        : (conversation?.row.accountId ?? writingAccount(accounts)),
    conversationId: mode === 'new' ? null : (conversation?.row.id ?? null),
    mode,
    to: [],
    cc: [],
    bcc: [],
    subject: '',
    text: '',
    html: null,
    attachments: [],
  }
  if (mode === 'new' || conversation === undefined) return blank
  return {
    ...blank,
    ...recipientsOf(mode, conversation, accounts),
    subject: prefixed(mode === 'forward' ? 'Fwd' : 'Re', conversation.row.subject),
    attachments: mode === 'forward' ? (originalOf(mode, conversation)?.attachments ?? []) : [],
  }
}
