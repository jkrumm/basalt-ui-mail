/**
 * `Composer`: a reply under a mail, a forward or a new mail, with formatting, attachments, saved drafts and send with
 * undo. It reads and writes through the `MailSource` alone. A queued mail turns it into a card with the Undo and the
 * outcome. The host app keeps it mounted until `onClose`, and mounts basalt-ui's `<ToastHost />` once, whose toast
 * reports a send the owner left early.
 *
 * A send never happens twice: one key per send intent, kept only for a repeat after an unlock or a lost answer, and a
 * lost answer is looked up in the outbox before anything is sent again.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import { LockOpen, Paperclip, PenLine, Send, Trash2, X } from 'lucide-react'
import { notify } from 'basalt-ui'
import { useFormat } from 'basalt-ui/core/format'
import { Badge } from 'basalt-ui/ui/badge'
import { Button } from 'basalt-ui/ui/button'
import { FileUpload } from 'basalt-ui/ui/file-upload'
import { Input } from 'basalt-ui/ui/input'
import { NativeSelect } from 'basalt-ui/ui/native-select'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import { MAX_ATTACHMENT_BYTES, MailError } from '../core/source.js'
import type { MailSource } from '../core/source.js'
import type {
  Address,
  AttachmentUpload,
  Conversation,
  Draft,
  MailAccount,
  OutboxItem,
  SavedDraft,
} from '../core/types.js'
import { freshDraft, lostNotice, originalOf } from './draft.js'
import type { DraftMode } from './draft.js'
import { textToHtml } from './editor-html.js'
import { newKey } from './key.js'
import { useMailKey } from './keys.js'
import { Recipients, splitRecipients, withRecipients } from './recipients.js'
import { rememberRecipients, trackSend } from './send.js'
import type { TrackedSend } from './send.js'
import { SentCard } from './sent-card.js'
import { addressLine } from './text.js'

const MailEditor = lazy(() => import('./editor.js').then((m) => ({ default: m.MailEditor })))

const AUTOSAVE_MS = 1000
const CHANGED = 'This draft changed elsewhere'

export type ComposerProps = {
  source: MailSource
  mode: DraftMode
  /** The conversation answered or forwarded; absent for a new mail. */
  conversation?: Conversation | undefined
  /** Opens this saved draft. Without it a new mail starts empty, and an answer takes its conversation's draft. */
  draftId?: string | undefined
  /** The account a new mail starts from. Default the one the source marks, else the first. */
  accountId?: string | undefined
  /** Takes focus once it is drawn: the recipients where they show, else the text. */
  autoFocus?: boolean | undefined
  /**
   * Asks the owner to unlock; true sends again, or reads a locked draft again. Without it a locked send keeps the draft
   * and a locked read offers Retry.
   */
  unlock?: (() => Promise<boolean>) | undefined
  /** Told the id of the draft it holds, once the source has one. */
  onDraft?: ((id: string) => void) | undefined
  /**
   * The draft was discarded, or the owner left the card of a queued mail. A composer taken away before that reports
   * the send by one toast.
   */
  onClose: () => void
  /**
   * The owner took a queued mail back by the toast, or asks there for the draft of one that did not leave: mount a
   * composer with that `draftId`. Without it the toast offers no way to the draft, which stays unsent. The card's own
   * Undo and Open draft reopen it in place.
   */
  onOpenDraft?: ((item: OutboxItem) => void) | undefined
  /**
   * Where the owner goes from the card of a queued mail, told after `onClose`: `back` to the list, `sent` to the mail
   * that left. Without it the card offers no way to the sent mail.
   */
  onLeave?: ((to: 'back' | 'sent', item: OutboxItem) => void) | undefined
}

export function Composer(props: ComposerProps): ReactElement {
  // One composer per mode, conversation and draft: another one starts from its own draft.
  const { mode, conversation, draftId = '' } = props
  const own = `${mode}:${conversation?.row.id ?? ''}:${draftId}`
  // Undo and Open draft on the card start this composer again from the mail's draft, in the same place.
  const [again, setAgain] = useState<{ of: string; draftId: string; round: number }>()
  const reopened = again?.of === own ? again : undefined
  return (
    <ComposerFor
      key={`${own}:${reopened?.round ?? 0}`}
      {...props}
      {...(reopened && { draftId: reopened.draftId, autoFocus: true })}
      onReopen={(id) =>
        setAgain((held) => ({ of: own, draftId: id, round: (held?.round ?? 0) + 1 }))
      }
    />
  )
}

type FormProps = ComposerProps & { onReopen: (draftId: string) => void }

type Loaded = {
  draft: Draft
  accounts: MailAccount[]
  /** The draft's send that may have left. */
  unconfirmed: OutboxItem | undefined
  /** The draft's send still waiting or on its way. */
  queued: OutboxItem | undefined
  /** What the outbox already held: none of it is a send made from here. */
  before: ReadonlySet<string>
}

export type DraftHold = {
  /** Settles when all that was typed is saved; rejects where the source refuses it. */
  written: Promise<unknown>
  /** Gives the composer back to the owner: the draft stays. */
  release: () => void
}

/** How to hold each open composer, by source and draft id. */
const holds = new WeakMap<MailSource, Map<string, () => DraftHold>>()

/**
 * Holds the composer that has this draft open, ahead of a discard from outside: from this call on it takes no input
 * and saves only what it already has, so no later write brings the draft back. Undefined where none has it open.
 */
export function holdDraft(source: MailSource, id: string): DraftHold | undefined {
  return holds.get(source)?.get(id)?.()
}

const codeOf = (error: unknown): string => (error instanceof MailError ? error.code : 'unavailable')

/** Whether a held draft is the one this mode continues: the box under a mail continues any of them. */
function continues(mode: DraftMode, held: DraftMode): boolean {
  return mode === 'reply' || (mode === 'forward') === (held === 'forward')
}

async function heldDraft(
  source: MailSource,
  mode: DraftMode,
  conversation: Conversation | undefined,
  draftId: string | undefined,
): Promise<SavedDraft | undefined> {
  if (draftId !== undefined) return source.draft.get(draftId)
  // Write starts empty every time: a new mail left unsent is opened from Drafts.
  if (mode === 'new') return undefined
  const id = conversation?.draftId
  if (id === undefined || id === null) return undefined
  try {
    const draft = await source.draft.get(id)
    return continues(mode, draft.mode) ? draft : undefined
  } catch (error) {
    if (error instanceof MailError && error.code === 'not-found') return undefined
    throw error
  }
}

async function load(
  source: MailSource,
  mode: DraftMode,
  conversation: Conversation | undefined,
  wanted: string | undefined,
  from: string | undefined,
): Promise<Loaded> {
  const [accounts, held, outbox] = await Promise.all([
    source.accounts(),
    heldDraft(source, mode, conversation, wanted),
    source.outbox(),
  ])
  const draftId = held?.id ?? conversation?.draftId
  const last = outbox.findLast((item) => item.draftId === draftId)
  const queued = last?.status === 'queued' || last?.status === 'sending' ? last : undefined
  // A draft that may have left is shown as that, never offered for sending again.
  const unconfirmed = last?.status === 'unconfirmed' ? last : undefined
  const before = new Set(outbox.map((item) => item.id))
  // A draft on its way is no longer the owner's to write in: the composer starts empty.
  const draft =
    queued === undefined && held !== undefined
      ? held
      : freshDraft(mode, conversation && { ...conversation, draftId: null }, accounts, from)
  return { draft, accounts, unconfirmed, queued, before }
}

function ComposerFor(props: FormProps): ReactElement {
  const { source, mode, conversation, draftId } = props
  const [loaded, setLoaded] = useState<Loaded | 'failed' | 'locked' | null>(null)
  const [round, setRound] = useState(0)
  // The conversation as first handed in is the one answered: a later read of it must not restart the draft.
  const [opened] = useState(conversation)
  // Likewise the account: the owner picks another in the mail itself.
  const [from] = useState(props.accountId)

  useEffect(() => {
    let current = true
    const read = async (): Promise<void> => {
      let next: Loaded | 'failed' | 'locked'
      try {
        next = await load(source, mode, opened, draftId, from)
      } catch (error) {
        next = codeOf(error) === 'session-required' ? 'locked' : 'failed'
      }
      if (current) setLoaded(next)
    }
    void read()
    return () => {
      current = false
    }
  }, [source, mode, opened, draftId, from, round])

  if (loaded === null) return <div data-slot="composer" aria-busy="true" />
  if (loaded === 'failed' || loaded === 'locked') {
    const again = (): void => {
      setLoaded(null)
      setRound((n) => n + 1)
    }
    return (
      <UnreadDraft
        slot="composer"
        className="flex items-center gap-2 text-sm"
        text={loaded === 'locked' ? 'The draft is locked' : 'The draft could not be read'}
        unlock={loaded === 'locked' ? props.unlock : undefined}
        again={again}
      />
    )
  }
  return <ComposerForm {...props} conversation={opened} loaded={loaded} />
}

/** A draft read that was refused or failed: it says which, with the way to read again. */
export function UnreadDraft({
  text,
  unlock,
  again,
  slot,
  className,
}: {
  text: string
  /** Given where the read was refused as locked and the owner can be asked to unlock. */
  unlock: (() => Promise<boolean>) | undefined
  again: () => void
  slot: string
  className: string
}): ReactElement {
  return (
    <div data-slot={slot} role="status" className={className}>
      <span className="text-muted-foreground">{text}</span>
      {unlock === undefined ? (
        <Button size="sm" onClick={again}>
          Retry
        </Button>
      ) : (
        <UnlockButton unlock={unlock} onUnlocked={again} />
      )}
    </div>
  )
}

function UnlockButton({
  unlock,
  onUnlocked,
}: {
  unlock: () => Promise<boolean>
  onUnlocked: () => void
}): ReactElement {
  const [busy, setBusy] = useState(false)
  // A second press before the button has drawn as busy must not ask twice.
  const asking = useRef(false)
  const ask = async (): Promise<void> => {
    if (asking.current) return
    asking.current = true
    setBusy(true)
    try {
      if (await unlock()) onUnlocked()
    } catch {
      // The draft stays locked and the button can be pressed again.
      notify('error', { message: 'Unlock failed' })
    } finally {
      asking.current = false
      setBusy(false)
    }
  }
  return (
    <Button size="sm" loading={busy} onClick={() => void ask()}>
      <LockOpen />
      Unlock
    </Button>
  )
}

const sizeOf = (files: readonly { size: number }[]): number =>
  files.reduce((sum, file) => sum + file.size, 0)

const TOO_LARGE = 'Attachments hold at most 18 MB together'

type Phase = 'editing' | 'unconfirmed'

type RecipientField = 'to' | 'cc' | 'bcc'

/** What stands in each recipient field and is no chip yet. */
const NOTHING_TYPED: Record<RecipientField, string> = { to: '', cc: '', bcc: '' }

type FieldProps = { value: string; onChange: (value: string) => void }

function FromAccount({ accounts, value, onChange }: FieldProps & { accounts: MailAccount[] }) {
  return (
    <NativeSelect
      aria-label="From account"
      value={value}
      options={accounts.map((account) => ({ value: account.id, label: account.address }))}
      onValueChange={onChange}
    />
  )
}

function Subject({ value, onChange }: FieldProps): ReactElement {
  return (
    <Input
      aria-label="Subject"
      placeholder="Subject"
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  )
}

/** The mail answered, read-only: the server appends it when it builds the MIME. */
function QuotedOriginal({ text }: { text: string }): ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button
        variant="link"
        size="sm"
        className="self-start"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        {open ? 'Hide quoted original' : 'Show quoted original'}
      </Button>
      {open && (
        <p className="m-0 max-w-prose text-sm/6 whitespace-pre-line text-muted-foreground">
          {text}
        </p>
      )}
    </div>
  )
}

function ComposerForm({
  source,
  mode,
  conversation,
  autoFocus = false,
  unlock,
  onDraft,
  onClose,
  onOpenDraft,
  onLeave,
  onReopen,
  loaded,
}: FormProps & { loaded: Loaded }): ReactElement {
  const f = useFormat()
  const { accounts } = loaded
  const [draft, setDraft] = useState<Draft>(loaded.draft)
  const [phase, setPhase] = useState<Phase>(
    loaded.unconfirmed === undefined ? 'editing' : 'unconfirmed',
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** The queued mail, whose card takes the composer's place. */
  const [queued, setQueued] = useState<TrackedSend | null>(null)
  const [expanded, setExpanded] = useState(mode === 'new' || mode === 'forward')
  const [attaching, setAttaching] = useState(false)
  const [seed, setSeed] = useState(() => ({
    epoch: 0,
    html: loaded.draft.html ?? (loaded.draft.text === '' ? '' : textToHtml(loaded.draft.text)),
  }))

  const latest = useRef(loaded.draft)
  const dirty = useRef(false)
  /** About to be discarded from outside: nothing changes it. */
  const holding = useRef(false)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const intent = useRef<string | null>(null)
  const lost = useRef(false)
  const sending = useRef(false)
  const attachFailures = useRef(0)
  const [typed, setTyped] = useState(NOTHING_TYPED)
  // Read by a send at once, before the field is drawn again.
  const standing = useRef(NOTHING_TYPED)
  const alive = useRef(true)
  const recipientFields = useRef<HTMLDivElement>(null)

  /** Writes run one at a time, so a slow save never creates a second draft or overtakes a later one. */
  const queue = <T,>(write: () => Promise<T>): Promise<T> => {
    const next = chain.current.then(write, write)
    chain.current = next.catch(() => {})
    return next
  }

  const show = (next: Draft): void => {
    latest.current = next
    if (alive.current) setDraft(next)
  }

  /**
   * Takes what the source set on a write, and keeps what was typed since. The account is the source's answer, unless
   * the owner has picked another one since the write was sent.
   */
  const take = (sent: Draft, saved: SavedDraft, attachments = false): void => {
    const current = latest.current
    show({
      ...current,
      id: saved.id,
      version: saved.version,
      accountId: current.accountId === sent.accountId ? saved.accountId : current.accountId,
      ...(attachments ? { attachments: saved.attachments } : {}),
    })
  }

  /**
   * Whether the source no longer holds the draft a write was for: it was deleted, not changed. A draft still there is
   * the owner's to keep apart, so its error stands.
   */
  const vanished = async (error: unknown, id: string | undefined): Promise<boolean> => {
    if (id === undefined || (codeOf(error) !== 'conflict' && codeOf(error) !== 'not-found'))
      return false
    try {
      await source.draft.get(id)
      return false
    } catch (read) {
      if (codeOf(read) === 'not-found') return true
      throw read
    }
  }

  /** Saves the typed text as a new draft: the held one is gone, or the owner keeps this text apart from it. */
  const saveAsNew = async (): Promise<void> => {
    const next: Draft = { ...latest.current }
    delete next.id
    delete next.version
    const saved = await source.draft.save(next)
    take(next, saved, true)
    const notice = lostNotice(next, saved)
    if (notice !== undefined) setNotice(notice)
  }

  /** Writes the held draft; where the source no longer holds it, the text is saved again as a new draft. */
  const saveHeld = async (): Promise<void> => {
    const sent = latest.current
    try {
      take(sent, await source.draft.save(sent))
    } catch (error) {
      if (!(await vanished(error, sent.id))) throw error
      await saveAsNew()
    }
  }

  const persist = async (): Promise<void> => {
    if (!dirty.current) return
    dirty.current = false
    try {
      await saveHeld()
    } catch (error) {
      dirty.current = true
      throw error
    }
  }

  const unsaved = (error: unknown): void => {
    const message = codeOf(error) === 'conflict' ? CHANGED : 'Draft not saved'
    if (alive.current) setNotice(message)
    else notify('error', { message })
  }

  const autosave = (): void => {
    clearTimeout(timer.current)
    void queue(persist).catch(unsaved)
  }

  /** Every change of the owner: a new send intent, saved after a pause. */
  const change = (patch: Partial<Draft>): void => {
    if (holding.current) return
    show({ ...latest.current, ...patch })
    dirty.current = true
    intent.current = null
    setNotice(null)
    clearTimeout(timer.current)
    timer.current = setTimeout(autosave, AUTOSAVE_MS)
  }

  const reload = (): void => {
    const { html, text } = latest.current
    setSeed((old) => ({ epoch: old.epoch + 1, html: html ?? textToHtml(text) }))
  }

  /** A queued mail turns the composer into its card; where the composer is gone, a toast reports it. */
  const track = (item: OutboxItem): void => {
    lost.current = false
    const kept = item.status === 'queued' || item.status === 'sending' || item.status === 'sent'
    const send = trackSend(source, item, { onOpenDraft, carded: kept && alive.current })
    if (!alive.current) return
    if (item.status === 'unconfirmed') setPhase('unconfirmed')
    else if (item.status === 'failed') {
      intent.current = null
      setNotice(item.reason ?? 'Not sent')
    } else if (kept) setQueued(send)
  }

  const write = (field: RecipientField, text: string): void => {
    standing.current = { ...standing.current, [field]: text }
    setTyped(standing.current)
  }

  /** Takes the addresses still standing as text in a recipient field; answers text that is none, which stays. */
  const commitTyped = (): string | undefined => {
    let refused: string | undefined
    for (const field of ['to', 'cc', 'bcc'] as const) {
      const text = standing.current[field].trim()
      if (text === '') continue
      const { taken, rest } = splitRecipients(text)
      if (taken.length > 0) {
        write(field, rest)
        change({ [field]: withRecipients(latest.current[field], taken) })
      }
      if (rest !== '') refused ??= rest
    }
    return refused
  }

  const attempt = async (): Promise<void> => {
    const invalid = commitTyped()
    if (invalid !== undefined) {
      setNotice(`Not an address: ${invalid}`)
      return
    }
    // An upload this send waits behind may fail: the mail must not leave without its file.
    const failures = attachFailures.current
    const { to, cc, bcc } = latest.current
    if (to.length + cc.length + bcc.length === 0) {
      setExpanded(true)
      setNotice('Add a recipient')
      return
    }
    const nameAll = (): void => {
      const { id } = latest.current
      if (id !== undefined) rememberRecipients(source, id, [...to, ...cc, ...bcc])
    }
    // A send whose answer was lost may have been queued: the outbox says so before anything is sent again.
    if (lost.current) {
      const queued = (await source.outbox()).findLast(
        (item) =>
          item.draftId === latest.current.id &&
          // A sent mail stays listed for a while, and the draft may have been kept with a newer text.
          !loaded.before.has(item.id) &&
          item.status !== 'cancelled' &&
          item.status !== 'failed',
      )
      if (queued !== undefined) {
        // It goes out as it was sent. An edit since then is not in it: that text is kept as a draft of its own.
        if (intent.current === null) {
          clearTimeout(timer.current)
          dirty.current = false
          await queue(saveAsNew)
          notify('warning', {
            message: 'Your edit is not in this mail. It is kept in Drafts',
            autoClose: false,
          })
        }
        track(queued)
        return
      }
      lost.current = false
    }
    clearTimeout(timer.current)
    if (latest.current.id === undefined) dirty.current = true
    await queue(persist)
    if (attachFailures.current !== failures) {
      setNotice('Attachment not added')
      return
    }
    const { id, version } = latest.current
    if (id === undefined || version === undefined) return
    intent.current ??= newKey()
    const key = intent.current
    const sendHeld = async (sendKey: string): Promise<OutboxItem> => {
      const current = latest.current
      if (current.id === undefined || current.version === undefined) {
        throw new MailError('invalid', 'the draft is not saved')
      }
      // A draft saved as new has another id.
      nameAll()
      try {
        return await source.send(current.id, current.version, sendKey)
      } catch (error) {
        if (codeOf(error) === 'unavailable') lost.current = true
        throw error
      }
    }
    // A draft the source no longer holds is saved again as new, and that one is sent under a new key: the refused
    // send queued nothing.
    const request = async (sendKey: string): Promise<OutboxItem> => {
      const refused = latest.current.id
      try {
        return await sendHeld(sendKey)
      } catch (error) {
        if (!(await vanished(error, refused))) throw error
        // Through the queue, behind a write in flight: a save that already rescued this draft is not saved again.
        await queue(async () => {
          if (latest.current.id === refused) await saveAsNew()
        })
        intent.current = newKey()
        return sendHeld(intent.current)
      }
    }
    try {
      track(await request(key))
    } catch (error) {
      if (codeOf(error) !== 'session-required' || !(await unlock?.())) throw error
      track(await request(key))
    }
  }

  /** Whether there is a mail to send: an untouched reply box is none. */
  const active = draft.text !== '' || expanded || attaching || draft.attachments.length > 0

  const send = async (): Promise<void> => {
    if (sending.current || phase !== 'editing' || !active) return
    sending.current = true
    setBusy(true)
    setNotice(null)
    try {
      await attempt()
    } catch (error) {
      const code = codeOf(error)
      if (code === 'session-required') setNotice('Unlock to send')
      else if (code === 'conflict') setNotice(CHANGED)
      else if (code === 'unavailable') setNotice('No answer. Send again: it goes out once')
      else setNotice(error instanceof Error ? error.message : 'Not sent')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  /** Adds one file to the held draft; a draft the source no longer holds is saved again as new first. */
  const addFile = async (file: AttachmentUpload): Promise<void> => {
    const sent = latest.current
    if (sent.id === undefined) return
    try {
      take(sent, await source.attachment.add(sent.id, file), true)
    } catch (error) {
      if (!(await vanished(error, sent.id))) throw error
      await saveAsNew()
      const again = latest.current
      if (again.id !== undefined) take(again, await source.attachment.add(again.id, file), true)
    }
  }

  const attach = (files: File[]): void => {
    if (sizeOf(latest.current.attachments) + sizeOf(files) > MAX_ATTACHMENT_BYTES) {
      setNotice(TOO_LARGE)
      return
    }
    intent.current = null
    setNotice(null)
    void queue(async () => {
      if (latest.current.id === undefined) dirty.current = true
      await persist()
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const type = file.type || 'application/octet-stream'
        await addFile({ name: file.name, type, bytes })
      }
    }).catch((error: unknown) => {
      attachFailures.current += 1
      setNotice(codeOf(error) === 'conflict' ? CHANGED : 'Attachment not added')
    })
  }

  const detach = (attachmentId: string): void => {
    intent.current = null
    void queue(async () => {
      if (latest.current.id === undefined) dirty.current = true
      await persist()
      const { id } = latest.current
      if (id !== undefined) {
        const sent = latest.current
        take(sent, await source.attachment.remove(id, attachmentId), true)
      }
    }).catch(() => setNotice('Attachment not removed'))
  }

  const discard = (): void => {
    clearTimeout(timer.current)
    const unwritten = dirty.current
    dirty.current = false
    void queue(async () => {
      const { id } = latest.current
      if (id !== undefined) await source.draft.discard(id)
    }).then(onClose, () => {
      // The draft stays, so what was typed is still to be saved.
      if (unwritten) {
        dirty.current = true
        autosave()
      }
      setNotice('Draft not discarded')
    })
  }

  /** The owner keeps the typed text apart from a draft that changed elsewhere: it is saved as a new draft. */
  const keepApart = (): void => {
    setNotice(null)
    void queue(saveAsNew).catch(unsaved)
  }

  const empty = draft.text === ''
  const reply = draft.mode === 'reply' || draft.mode === 'replyAll'
  const canSuggest = queued === null && phase === 'editing' && empty && reply

  const suggest = async (): Promise<void> => {
    const id = latest.current.conversationId
    if (!canSuggest || id === null) return
    try {
      const { text } = await source.suggest(id)
      // What was typed meanwhile stands.
      if (!alive.current || latest.current.text !== '') return
      change({ text, html: textToHtml(text) })
      reload()
    } catch {
      setNotice('No draft came back')
    }
  }

  const box = useRef<HTMLDivElement>(null)
  useMailKey('draft', canSuggest ? () => void suggest() : undefined, box, { anywhere: true })

  // What was typed is saved when the composer goes, and a mail queued before it came is followed to its end.
  const leave = useRef(autosave)
  leave.current = autosave
  const resume = useRef(() => {
    if (loaded.queued !== undefined) trackSend(source, loaded.queued, { onOpenDraft })
  })
  useEffect(() => {
    alive.current = true
    resume.current()
    return () => {
      alive.current = false
      if (dirty.current) leave.current()
    }
  }, [])

  const [held, setHeld] = useState(false)
  const hold = useRef<() => DraftHold>(undefined)
  hold.current = () => {
    holding.current = true
    setHeld(true)
    clearTimeout(timer.current)
    return {
      written: queue(persist),
      release: () => {
        holding.current = false
        setHeld(false)
        if (dirty.current) autosave()
      },
    }
  }
  const heldId = draft.id
  useEffect(() => {
    if (heldId === undefined) return
    const open = holds.get(source) ?? new Map<string, () => DraftHold>()
    holds.set(source, open)
    const take = (): DraftHold => hold.current!()
    open.set(heldId, take)
    return () => {
      if (open.get(heldId) === take) open.delete(heldId)
    }
  }, [source, heldId])

  const tell = useRef(onDraft)
  tell.current = onDraft
  useEffect(() => {
    if (draft.id !== undefined) tell.current?.(draft.id)
  }, [draft.id])

  useEffect(() => {
    if (autoFocus) recipientFields.current?.querySelector('input')?.focus()
  }, [autoFocus])

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    event.stopPropagation()
    void send()
  }

  if (queued !== null) {
    const leave = (to: 'back' | 'sent'): void => {
      onClose()
      onLeave?.(to, queued.item)
    }
    const reopen = (): void => onReopen(queued.item.draftId)
    return (
      <SentCard
        send={queued}
        reply={mode !== 'new'}
        onUndone={reopen}
        onOpenDraft={reopen}
        onBack={() => leave('back')}
        onViewSent={onLeave && (() => leave('sent'))}
      />
    )
  }

  if (phase === 'unconfirmed') {
    const sentTo = addressLine([
      ['To', draft.to],
      ['Cc', draft.cc],
      ['Bcc', draft.bcc],
    ])
    return (
      <div data-slot="composer" role="status" className="flex min-w-0 flex-col gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warn">Not confirmed</Badge>
          <span className="text-muted-foreground">The mail may have left</span>
          <Button size="sm" onClick={onClose}>
            <X />
            Close
          </Button>
        </div>
        {sentTo !== undefined && <span className="text-muted-foreground">{sentTo}</span>}
        {draft.subject !== '' && <span className="font-medium">{draft.subject}</span>}
        {draft.text !== '' && <p className="m-0 max-w-prose whitespace-pre-line">{draft.text}</p>}
      </div>
    )
  }

  const addressed = addressLine([
    ['To', draft.to],
    ['Cc', draft.cc],
    ['Bcc', draft.bcc],
  ])
  const from = accounts.find((account) => account.id === draft.accountId)?.address
  const original =
    conversation === undefined || draft.mode === 'new'
      ? undefined
      : originalOf(draft.mode, conversation)
  const label = (reply && !expanded && addressed) || 'Message'
  const recipients = (title: string, field: RecipientField): ReactElement => (
    <Recipients
      label={title}
      source={source}
      value={draft[field]}
      onChange={(value: Address[]) => change({ [field]: value })}
      text={typed[field]}
      onText={(text) => write(field, text)}
      onInvalid={(text) => setNotice(`Not an address: ${text}`)}
    />
  )

  return (
    <div
      ref={box}
      data-slot="composer"
      inert={held || busy}
      aria-busy={busy}
      className="flex min-w-0 flex-col gap-3"
      onKeyDownCapture={onKeyDown}
    >
      {expanded ? (
        <div ref={recipientFields} className="flex min-w-0 flex-col gap-2">
          {draft.mode === 'new' && accounts.length > 1 && (
            <FromAccount
              accounts={accounts}
              value={draft.accountId}
              onChange={(accountId) => change({ accountId })}
            />
          )}
          {recipients('To', 'to')}
          {recipients('Cc', 'cc')}
          {recipients('Bcc', 'bcc')}
          {!reply && <Subject value={draft.subject} onChange={(subject) => change({ subject })} />}
        </div>
      ) : (
        active && (
          <Button
            variant="link"
            size="sm"
            className="max-w-full shrink self-start text-start wrap-anywhere whitespace-normal"
            onClick={() => setExpanded(true)}
          >
            {addressed ?? 'Add recipients'}
          </Button>
        )
      )}

      <Suspense
        fallback={
          <div className="rounded-ctrl border border-input bg-field px-3 py-2 text-sm text-faint">
            {label}
          </div>
        }
      >
        <MailEditor
          key={seed.epoch}
          initialHtml={seed.html}
          label={label}
          toolbar={active}
          autoFocus={autoFocus && !expanded}
          onChange={(html, text) => {
            if (html === (latest.current.html ?? '') && text === latest.current.text) return
            change({ html: html === '' ? null : html, text })
          }}
        />
      </Suspense>

      {original !== undefined && original.text !== '' && <QuotedOriginal text={original.text} />}

      {draft.attachments.length > 0 && (
        <ul aria-label="Attachments" className="flex flex-wrap gap-2">
          {draft.attachments.map((file) => (
            <li key={file.id} className="flex items-center gap-1 text-sm">
              <span>{file.name}</span>
              <span className="text-muted-foreground">
                {f.number(file.size / 1024, {
                  style: 'unit',
                  unit: 'kilobyte',
                  maximumFractionDigits: 0,
                })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                shape="icon"
                aria-label={`Remove ${file.name}`}
                onClick={() => detach(file.id)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {attaching && (
        <FileUpload
          aria-label="Attach files"
          multiple
          hint={null}
          value={[]}
          onValueChange={attach}
        />
      )}

      {notice !== null && (
        <p role="status" className="m-0 text-sm text-foreground">
          {notice}
        </p>
      )}
      {notice === CHANGED && (
        <Button size="sm" variant="secondary" className="self-start" onClick={keepApart}>
          Save as new draft
        </Button>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {active && (
          <>
            <Button variant="primary" loading={busy} onClick={() => void send()}>
              <Send />
              Send
            </Button>
            {from !== undefined && (
              <span className="text-sm text-muted-foreground">{`from ${from}`}</span>
            )}
          </>
        )}
        {canSuggest && (
          <Button variant="secondary" onClick={() => void suggest()}>
            <PenLine />
            Draft
          </Button>
        )}
        <Tooltip label="Attach files">
          <Button
            variant="ghost"
            shape="icon"
            aria-label="Attach files"
            aria-expanded={attaching}
            onClick={() => setAttaching((open) => !open)}
          >
            <Paperclip />
          </Button>
        </Tooltip>
        {(active || draft.id !== undefined) && (
          <Tooltip label="Discard draft">
            <Button variant="ghost" shape="icon" aria-label="Discard draft" onClick={discard}>
              <Trash2 />
            </Button>
          </Tooltip>
        )}
      </div>
    </div>
  )
}
