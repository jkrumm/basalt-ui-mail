/**
 * `Composer`: a reply under a mail, a forward or a new mail, with formatting, attachments, saved drafts and send with
 * undo. It reads and writes through the `MailSource` alone. The host app mounts basalt-ui's `<ToastHost />` once,
 * which carries the Undo, and keeps the composer mounted until `onClose`.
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
  Conversation,
  Draft,
  MailAccount,
  OutboxItem,
  SavedDraft,
} from '../core/types.js'
import { freshDraft, originalOf } from './draft.js'
import type { DraftMode } from './draft.js'
import { textToHtml } from './editor-html.js'
import { newKey } from './key.js'
import { useMailKey } from './keys.js'
import { Recipients, parseAddress } from './recipients.js'
import { trackSend } from './send.js'
import type { SendOutcome } from './send.js'
import { addressLine } from './text.js'

const MailEditor = lazy(() => import('./editor.js').then((m) => ({ default: m.MailEditor })))

const AUTOSAVE_MS = 1000

export type ComposerProps = {
  source: MailSource
  mode: DraftMode
  /** The conversation answered or forwarded; absent for a new mail. */
  conversation?: Conversation | undefined
  /** Opens this saved draft instead of the newest one of the mode and conversation. */
  draftId?: string | undefined
  /** Takes focus once it is drawn: the recipients where they show, else the text. */
  autoFocus?: boolean | undefined
  /**
   * Asks the owner to unlock; true sends again, or reads a locked draft again. Without it a locked send keeps the draft
   * and a locked read offers Retry.
   */
  unlock?: (() => Promise<boolean>) | undefined
  /** The mail has left, or the draft was discarded. */
  onClose: () => void
}

export function Composer(props: ComposerProps): ReactElement {
  // One composer per mode, conversation and draft: another one starts from its own draft.
  const { mode, conversation, draftId = '' } = props
  return <ComposerFor key={`${mode}:${conversation?.row.id ?? ''}:${draftId}`} {...props} />
}

type Loaded = { draft: Draft; accounts: MailAccount[]; pending: OutboxItem | undefined }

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
  // Write continues the newest unsent new mail.
  if (mode === 'new') return (await source.draft.list()).find((draft) => draft.mode === 'new')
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
): Promise<Loaded> {
  const [accounts, held, outbox] = await Promise.all([
    source.accounts(),
    heldDraft(source, mode, conversation, wanted),
    source.outbox(),
  ])
  const draftId = held?.id ?? conversation?.draftId
  // A draft that may have left is shown as that, never offered for sending again.
  const pending = outbox.findLast(
    (item) =>
      item.draftId === draftId &&
      (item.status === 'queued' || item.status === 'sending' || item.status === 'unconfirmed'),
  )
  return { draft: held ?? freshDraft(mode, conversation, accounts), accounts, pending }
}

function ComposerFor(props: ComposerProps): ReactElement {
  const { source, mode, conversation, draftId } = props
  const [loaded, setLoaded] = useState<Loaded | 'failed' | 'locked' | null>(null)
  const [round, setRound] = useState(0)
  // The conversation as first handed in is the one answered: a later read of it must not restart the draft.
  const [opened] = useState(conversation)

  useEffect(() => {
    let current = true
    const read = async (): Promise<void> => {
      let next: Loaded | 'failed' | 'locked'
      try {
        next = await load(source, mode, opened, draftId)
      } catch (error) {
        next = codeOf(error) === 'session-required' ? 'locked' : 'failed'
      }
      if (current) setLoaded(next)
    }
    void read()
    return () => {
      current = false
    }
  }, [source, mode, opened, draftId, round])

  if (loaded === null) return <div data-slot="composer" aria-busy="true" />
  if (loaded === 'failed' || loaded === 'locked') {
    const again = (): void => {
      setLoaded(null)
      setRound((n) => n + 1)
    }
    return (
      <div data-slot="composer" role="status" className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">
          {loaded === 'locked' ? 'The draft is locked' : 'The draft could not be read'}
        </span>
        {loaded === 'locked' && props.unlock !== undefined ? (
          <UnlockButton unlock={props.unlock} onUnlocked={again} />
        ) : (
          <Button size="sm" onClick={again}>
            Retry
          </Button>
        )}
      </div>
    )
  }
  return <ComposerForm {...props} conversation={opened} loaded={loaded} />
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

type Phase = 'editing' | 'sending' | 'unconfirmed'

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

function phaseOf(pending: OutboxItem | undefined): Phase {
  if (pending === undefined) return 'editing'
  return pending.status === 'unconfirmed' ? 'unconfirmed' : 'sending'
}

function ComposerForm({
  source,
  mode,
  conversation,
  autoFocus = false,
  unlock,
  onClose,
  loaded,
}: ComposerProps & { loaded: Loaded }): ReactElement {
  const f = useFormat()
  const { accounts } = loaded
  const [draft, setDraft] = useState<Draft>(loaded.draft)
  const [phase, setPhase] = useState<Phase>(() => phaseOf(loaded.pending))
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(mode === 'new' || mode === 'forward')
  const [attaching, setAttaching] = useState(false)
  const [seed, setSeed] = useState(() => ({
    epoch: 0,
    html: loaded.draft.html ?? (loaded.draft.text === '' ? '' : textToHtml(loaded.draft.text)),
  }))

  const latest = useRef(loaded.draft)
  const dirty = useRef(false)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const intent = useRef<string | null>(null)
  const lost = useRef(false)
  const sending = useRef(false)
  const attachFailures = useRef(0)
  const typed = useRef({ to: '', cc: '', bcc: '' })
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

  /** Takes what the source set on a write, and keeps what was typed since. */
  const take = (saved: SavedDraft, attachments = false): void => {
    show({
      ...latest.current,
      id: saved.id,
      version: saved.version,
      ...(attachments ? { attachments: saved.attachments } : {}),
    })
  }

  const persist = async (): Promise<void> => {
    if (!dirty.current) return
    dirty.current = false
    try {
      take(await source.draft.save(latest.current))
    } catch (error) {
      dirty.current = true
      throw error
    }
  }

  const unsaved = (error: unknown): void => {
    const message =
      codeOf(error) === 'conflict' ? 'This draft changed elsewhere' : 'Draft not saved'
    if (alive.current) setNotice(message)
    else notify('error', { message })
  }

  const autosave = (): void => {
    clearTimeout(timer.current)
    void queue(persist).catch(unsaved)
  }

  /** Every change of the owner: a new send intent, saved after a pause. */
  const change = (patch: Partial<Draft>): void => {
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

  /** After an undo or a failure the source may hold the draft at another version, or no longer. */
  const reread = async (): Promise<void> => {
    const { id } = latest.current
    if (id === undefined) return
    try {
      take(await source.draft.get(id))
    } catch (error) {
      if (codeOf(error) !== 'not-found') return
      const next = { ...latest.current }
      delete next.id
      delete next.version
      show(next)
      dirty.current = true
    }
  }

  const ended = (outcome: SendOutcome): void => {
    if (!alive.current) return
    if (outcome === 'sent') {
      onClose()
      return
    }
    if (outcome === 'unconfirmed') {
      setPhase('unconfirmed')
      return
    }
    intent.current = null
    void queue(reread).then(() => {
      if (!alive.current) return
      reload()
      setNotice(outcome === 'failed' ? 'Not sent' : null)
      setPhase('editing')
    })
  }

  const track = (item: OutboxItem): void => {
    lost.current = false
    if (item.status === 'queued' || item.status === 'sending') setPhase('sending')
    trackSend(source, item, ended)
  }

  /** Takes the addresses still standing as text in a recipient field; answers text that is none. */
  const commitTyped = (): string | undefined => {
    for (const field of ['to', 'cc', 'bcc'] as const) {
      const text = typed.current[field].trim()
      if (text === '') continue
      const parsed = parseAddress(text)
      // Refused once: the next send goes without it.
      typed.current[field] = ''
      if (parsed === null) return text
      const chosen = latest.current[field]
      if (!chosen.some((entry) => entry.address === parsed.address)) {
        change({ [field]: [...chosen, parsed] })
      }
    }
    return undefined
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
    // A send whose answer was lost may have been queued: the outbox says so before anything is sent again.
    if (lost.current) {
      const queued = (await source.outbox()).findLast(
        (item) =>
          item.draftId === latest.current.id &&
          item.status !== 'cancelled' &&
          item.status !== 'failed',
      )
      if (queued !== undefined) {
        // It goes out as it was sent. An edit since then is not in it, which the owner must know while Undo is open.
        if (intent.current === null) {
          notify('warning', { message: 'Your edit is not in this mail', autoClose: false })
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
    const request = async (): Promise<OutboxItem> => {
      try {
        return await source.send(id, version, key)
      } catch (error) {
        if (codeOf(error) === 'unavailable') lost.current = true
        throw error
      }
    }
    try {
      track(await request())
    } catch (error) {
      if (codeOf(error) !== 'session-required' || !(await unlock?.())) throw error
      track(await request())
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
      else if (code === 'conflict') setNotice('This draft changed elsewhere')
      else if (code === 'unavailable') setNotice('No answer. Send again: it goes out once')
      else setNotice(error instanceof Error ? error.message : 'Not sent')
    } finally {
      sending.current = false
      setBusy(false)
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
      const { id } = latest.current
      if (id === undefined) return
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const type = file.type || 'application/octet-stream'
        take(await source.attachment.add(id, { name: file.name, type, bytes }), true)
      }
    }).catch(() => {
      attachFailures.current += 1
      setNotice('Attachment not added')
    })
  }

  const detach = (attachmentId: string): void => {
    intent.current = null
    void queue(async () => {
      if (latest.current.id === undefined) dirty.current = true
      await persist()
      const { id } = latest.current
      if (id !== undefined) take(await source.attachment.remove(id, attachmentId), true)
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

  const empty = draft.text === ''
  const reply = draft.mode === 'reply' || draft.mode === 'replyAll'
  const canSuggest = phase === 'editing' && empty && reply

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

  // What was typed is saved when the composer goes, and a mail already queued is followed to its end.
  const leave = useRef(autosave)
  leave.current = autosave
  const resume = useRef(() => {
    if (loaded.pending !== undefined) trackSend(source, loaded.pending, ended)
  })
  useEffect(() => {
    alive.current = true
    resume.current()
    return () => {
      alive.current = false
      if (dirty.current) leave.current()
    }
  }, [])

  useEffect(() => {
    if (autoFocus) recipientFields.current?.querySelector('input')?.focus()
  }, [autoFocus])

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    event.stopPropagation()
    void send()
  }

  if (phase !== 'editing') {
    return (
      <div data-slot="composer" role="status" className="flex flex-wrap items-center gap-2 text-sm">
        {phase === 'sending' ? (
          <span className="text-muted-foreground">Sending</span>
        ) : (
          <>
            <Badge tone="warn">Not confirmed</Badge>
            <span className="text-muted-foreground">The mail may have left</span>
            <Button size="sm" onClick={onClose}>
              Close
            </Button>
          </>
        )}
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
  const recipients = (title: string, field: 'to' | 'cc' | 'bcc'): ReactElement => (
    <Recipients
      label={title}
      source={source}
      value={draft[field]}
      onChange={(value: Address[]) => change({ [field]: value })}
      onTyped={(text) => (typed.current[field] = text)}
      onInvalid={(text) => setNotice(`Not an address: ${text}`)}
    />
  )

  return (
    <div
      ref={box}
      data-slot="composer"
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
