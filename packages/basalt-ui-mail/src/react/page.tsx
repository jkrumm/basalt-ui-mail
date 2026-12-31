/**
 * `MailPage`: the whole mail client over one `MailSource`. One bar (the boxes with their counts, the account filter,
 * the search and Write), the list of the box, the open mail with its reply, and its context beside it from the `wide`
 * tier of the mail pane, else behind a button. On a phone the open mail takes the whole page, and writing and the
 * context open as full-height sheets. It fills the height its parent gives it and holds its own query client; the host
 * mounts basalt-ui's `<ToastHost />` once, which carries every Undo.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode, RefObject } from 'react'
import {
  QueryClientProvider,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Mail, PanelRight, SquarePen } from 'lucide-react'
import { externalField, notify, useNow } from 'basalt-ui'
import { createQueryClient, shotState, shouldRetryQuery } from 'basalt-ui/data'
import {
  EmptyState,
  Heading,
  Page,
  PageBar,
  QueryState,
  SplitPage,
  useSizeClass,
} from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import { ScrollArea } from 'basalt-ui/ui/scroll-area'
import { ControlHome, filter, filters } from 'basalt-ui/controls'
import type { ControlsSlot } from 'basalt-ui/controls'
import { Segmented } from 'basalt-ui/ui/segmented'
import { Sheet, SheetContent, SheetTrigger } from 'basalt-ui/ui/sheet'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { MailError } from '../core/source.js'
import type { MailSource } from '../core/source.js'
import type {
  Action,
  Conversation,
  ConversationRow,
  Draft,
  OutboxItem,
  SavedDraft,
} from '../core/types.js'
import {
  MAIL,
  accountsQuery,
  conversationQuery,
  countsQuery,
  draftsQuery,
  listQuery,
  listsQuery,
  queuedQuery,
  senderQuery,
  sendsQuery,
  stuckQuery,
} from '../queries/index.js'
import { BoxMenu, MAILBOXES } from './boxes.js'
import type { BoxCount } from './boxes.js'
import { Composer } from './composer.js'
import type { ComposerProps } from './composer.js'
import { ContextColumn } from './context.js'
import { ConversationView } from './conversation.js'
import type { ReplyMode } from './conversation.js'
import { DraftList, draftsFrom } from './drafts.js'
import { HelpSheet } from './help.js'
import { keyOrigin, useMailKey } from './keys.js'
import { ConversationList } from './list.js'
import { CHIPS, SEARCH_DEBOUNCE_MS, chipsIn, withChips } from './search.js'
import { MoreMenu } from './more.js'
import type { MoreAct, Verdict } from './more.js'
import { ListsBar } from './reading.js'
import { Screener } from './screener.js'
import { cardedSends, reopenCard, trackSend, watchCards, watchSends } from './send.js'
import { SendingLine, StuckLine, heldBy, unlisted } from './sending.js'
import { SnoozeMenu } from './snooze.js'
import { named } from './text.js'
import { lists, useFeed, useWatch, useWrites } from './use-mail.js'
import type { MailTab, MailTask, MailWrites } from './use-mail.js'

/** Where the owner is: what a host keeps in its address. */
export type MailLocation = {
  tab: MailTab
  /** The id of the open conversation. */
  conversation?: string | undefined
  /** A search, as `parseQuery` reads it. */
  query?: string | undefined
  /** The id of the account the page is narrowed to. One the source does not list reads as all accounts. */
  account?: string | undefined
}

export type MailPageProps = {
  /** Keep it stable across renders: a new source starts from nothing. */
  source: MailSource
  /** Controls the page. Without it the page keeps its own place, from the inbox on. */
  location?: MailLocation | undefined
  onLocationChange?: ((location: MailLocation) => void) | undefined
  /**
   * Who draws the way between the boxes. `tabs`: the bar holds them as tabs. `host`: the host does, from `MAILBOXES`
   * and `location`, and the bar names the open box. On a phone the bar has one menu of the boxes either way. Default
   * `tabs`.
   */
  navigation?: 'tabs' | 'host' | undefined
  /**
   * Asks the owner to unlock; true sends again, or reads a locked draft again. Without it a locked send keeps the draft
   * and a locked read offers Retry.
   */
  unlock?: (() => Promise<boolean>) | undefined
  /** Makes a task of a conversation, which is then linked to it. Without it there is no Task. */
  createTask?: ((row: ConversationRow) => Promise<MailTask>) | undefined
  /** The origin of the source's image proxy. Without it no remote image loads in an HTML mail. */
  imageOrigin?: string | undefined
  /** The reading clock. Default the current time. */
  now?: Date | number | undefined
  /**
   * Binds `?` to the page's own list of keys. Default true. A host inside basalt-ui's `AppShell` passes false: the
   * shell's shortcut list shows them.
   */
  keyboardHelp?: boolean | undefined
}

/** What a box says while it holds nothing. */
const EMPTY: Record<MailTab, string> = {
  inbox: 'Nothing to do.',
  updates: 'No updates.',
  reading: 'Nothing from your newsletters. Follow more under Lists.',
  waiting: 'Nobody owes you an answer.',
  snoozed: 'Nothing snoozed.',
  drafts: 'No drafts.',
  sent: 'Nothing sent yet.',
  done: 'Nothing done yet.',
  all: 'No mail.',
}

/** The account filter's own value for no account: an id would name one. */
const ALL_ACCOUNTS = '*'

const MINUTE_MS = 60_000
/** One value for "nothing on its way", so the effect that follows sends runs only when the list changes. */
const NONE_QUEUED: OutboxItem[] = []

/** The header of a search: it names the scope, since no tab is selected over the results. */
const RESULTS = 'Results in all mail'

const TOASTS: Record<MoreAct['type'], [done: string, failed: string]> = {
  unread: ['Marked unread', 'Not marked'],
  star: ['Starred', 'Not starred'],
  unstar: ['Star removed', 'Star not removed'],
  trash: ['Moved to trash', 'Not moved'],
  spam: ['Marked as spam', 'Not marked'],
}

/** A MailError other than `unavailable` is an answer: asking again changes nothing. */
const retry = (count: number, error: unknown): boolean =>
  !(error instanceof MailError && error.code !== 'unavailable') && shouldRetryQuery(count, error)

const newClient = () => createQueryClient({ defaultOptions: { queries: { retry } } })

export function MailPage(props: MailPageProps): ReactElement {
  const { source } = props
  // One client per source: its answers must never show for another one.
  const [held, setHeld] = useState(() => ({ source, client: newClient(), round: 0 }))
  if (held.source !== source) setHeld({ source, client: newClient(), round: held.round + 1 })
  return (
    <QueryClientProvider client={held.client}>
      <Screen key={held.round} {...props} />
    </QueryClientProvider>
  )
}

/** What the mail pane holds in place of the open mail: a new mail, or a saved draft opened by hand. */
type Writing = { draftId?: string | undefined; round?: number | undefined }

const samePlace = (a: MailLocation, b: MailLocation): boolean =>
  a.tab === b.tab &&
  a.conversation === b.conversation &&
  (a.query ?? '') === (b.query ?? '') &&
  a.account === b.account

/** Whether the way out of the lane is called Archive: nothing in a newsletter or an update is to be done. */
const isArchived = ({ lane }: ConversationRow): boolean => lane === 'reading' || lane === 'records'

/** Whether Done has something left to do on a row. */
const isOpen = (row: ConversationRow): boolean =>
  row.state === null ? row.folder === 'inbox' : row.state !== 'done'

function useLocation({
  location,
  onLocationChange,
}: MailPageProps): [MailLocation, (next: MailLocation) => void] {
  const [own, setOwn] = useState<MailLocation>(location ?? { tab: 'inbox' })
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const go = (next: MailLocation): void => {
    // An Undo outlives the page; it must not move a host that has gone elsewhere.
    if (!mounted.current) return
    setOwn(next)
    onLocationChange?.(next)
  }
  return [location ?? own, go]
}

function Screen(props: MailPageProps): ReactElement {
  const {
    source,
    unlock,
    createTask,
    imageOrigin,
    navigation = 'tabs',
    keyboardHelp = true,
  } = props
  const [location, go] = useLocation(props)
  const { tab, conversation: openId, query } = location
  const minute = useNow(MINUTE_MS)
  const now = props.now ?? minute
  const root = useRef<HTMLDivElement>(null)
  const listPane = useRef<HTMLDivElement>(null)
  const [writing, setWriting] = useState<Writing | null>(null)
  /** A failed reply opened from the outbox line: the reply box of its mail takes this draft. */
  const [resumed, setResumed] = useState<Draft | null>(null)
  const [snoozing, setSnoozing] = useState<{ row: ConversationRow; anchor: Element | null }>()
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [help, setHelp] = useState(false)
  // The bar's box commits the query to the address after a pause; a non-empty query is a search.
  const commitQuery = (next: string): void => go({ ...location, query: next })
  const searching = (query ?? '').trim() !== ''

  const accounts = useQuery(accountsQuery(source))
  // The filter holds until the source has answered; an account it does not list, or cannot tell, hides no mail.
  const known = accounts.data?.some(({ id }) => id === location.account) ?? !accounts.isError
  const account = known ? location.account : undefined

  // A move of the host's own, such as its Back button, leaves a new mail too.
  const place = JSON.stringify([tab, openId, location.account])
  const [seenPlace, setSeenPlace] = useState(place)
  if (place !== seenPlace) {
    setSeenPlace(place)
    setWriting(null)
  }

  const counts = useQuery(countsQuery(account)).data
  // Chrome only: a phone mounts sheets where a wider screen writes in place.
  const phone = useSizeClass() === 'compact'
  // On a phone the open mail takes the whole page, bar included.
  const bar = !phone || openId === undefined
  useWatch(source)
  const writes = useWrites(source, createTask)
  const feed = useFeed(source, tab, { query, account })
  const stuck = useQuery(stuckQuery(source)).data ?? []
  // A search lists all mail, whatever tab it was typed on.
  const drafting = tab === 'drafts' && !searching
  const drafts = draftsFrom(useQuery(draftsQuery(source)).data ?? [], account)
  // Mail still on its way is no draft: Sent is where its Undo stays once the toast is dismissed.
  const queued = useQuery(queuedQuery(source)).data ?? NONE_QUEUED
  const rows = drafting ? [] : (feed.phase.data ?? [])
  const sentTab = tab === 'sent' && !searching
  // These two boxes keep a row wherever its mail goes.
  const keepsRows = sentTab || (tab === 'all' && !searching)
  const sends = useQuery({ ...sendsQuery(source), enabled: sentTab }).data ?? NONE_QUEUED
  // A send names no account, so its line goes once the list of every account holds its mail, not only the filtered one.
  const everySent = useInfiniteQuery({ ...listQuery(source, { sent: true }), enabled: sentTab })
  const sentRows = everySent.data?.pages.flatMap((page) => page.items)
  // Before the list answered, a mail that left may be in it: only what has not left is drawn then.
  const onTop = !sentTab
    ? NONE_QUEUED
    : unlisted(sends, sentRows ?? [], everySent.hasNextPage).filter(
        (item) => sentRows !== undefined || item.status !== 'sent',
      )
  // A mail the list holds did leave, whatever its send was last told.
  const left = sentTab ? heldBy(sentRows ?? []) : undefined
  // A send whose card is on screen is told there, once.
  const carded = useSyncExternalStore(
    (onChange) => watchCards(source, onChange),
    () => cardedSends(source),
    () => cardedSends(source),
  )
  const unsent = stuck.filter((item) => !left?.has(item.id) && !carded.has(item.id))
  /** The draft of the new mail on screen, once it has one. */
  const newDraft = useRef<string | undefined>(undefined)
  // An open newsletter is only read and archived: no reply or context.
  const reading = tab === 'reading'
  // These lanes carry no state: their mail is archived, never done or snoozed.
  const archives = reading || tab === 'updates'
  const picked = useQuery({ ...listsQuery(source), enabled: reading }).data

  const open = (conversation: string | undefined, draft: Draft | null = null): void => {
    setWriting(null)
    setResumed(draft)
    go({ ...location, conversation })
  }

  /** The mail after the open one opens: what Out of sight leaves the owner with. */
  const openNext = (): void => {
    const at = rows.findIndex((entry) => entry.id === openId)
    open(at === -1 ? undefined : rows[at + 1]?.id)
  }

  // An Undo comes seconds later, when the owner may be elsewhere: it asks where they are then.
  const latest = useRef({ location, writing, open, go })
  latest.current = { location, writing, open, go }

  /**
   * Settles a mail. The open one gives way to the next in the list. An Undo brings it back, and reopens it only for an
   * owner who has not moved since.
   */
  const settle = (
    row: ConversationRow,
    change: Action | Verdict,
    toast: [string, string],
    leaves = true,
  ): void => {
    // A row that stays keeps its mail open.
    const goes = leaves && !keepsRows
    const moves = goes && writing === null && row.id === openId
    const at = rows.findIndex((entry) => entry.id === row.id)
    const left = { ...location, conversation: at === -1 ? undefined : rows[at + 1]?.id }
    if (moves) open(left.conversation)
    const onUndone = (): void => {
      const now = latest.current
      if (moves && now.writing === null && samePlace(now.location, left)) now.open(row.id)
    }
    const how = { leaves: goes, onUndone }
    void writes.settle(row, change, { done: toast[0], failed: toast[1] }, how)
  }
  // A lane without states has no Done of its own: what is read there leaves the inbox.
  const done = (row: ConversationRow): void =>
    settle(
      row,
      row.state === null ? { type: 'archive' } : { type: 'state', state: 'done' },
      isArchived(row) ? ['Archived', 'Not archived'] : ['Done', 'Not done'],
    )
  const snooze = (row: ConversationRow, until: string): void =>
    settle(row, { type: 'snooze', until }, ['Snoozed', 'Not snoozed'], tab !== 'snoozed')
  const move = (row: ConversationRow, verdict: Verdict, label: string): void => {
    const lane = verdict.lane ?? row.lane
    // Only the lane people carries a state; a mail that enters it without one is new.
    const next = { lane, state: lane === 'people' ? (verdict.state ?? row.state ?? 'new') : null }
    settle(row, verdict, [`Moved to ${label}`, 'Not moved'], !lists(tab, next))
  }
  const apply = (row: ConversationRow, act: MoreAct): void =>
    settle(row, act, TOASTS[act.type], act.type === 'trash' || act.type === 'spam')

  /** `j` and `k`: from the row the focus is on, else from the open mail, as the list moves its focus. */
  const step = (by: 1 | -1, event: KeyboardEvent): boolean => {
    const focused = keyOrigin(event)?.getAttribute('data-mail-open')
    const from = rows.findIndex((entry) => entry.id === (focused ?? openId))
    const next = rows[from === -1 ? 0 : from + by]
    if (next === undefined) {
      if (by === 1 && feed.hasMore) feed.loadMore()
      return false
    }
    open(next.id)
    listPane.current
      ?.querySelector(`[data-mail-open="${CSS.escape(next.id)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
    return true
  }
  useMailKey('next', (event) => step(1, event), root)
  useMailKey('previous', (event) => step(-1, event), root)
  useMailKey(
    'open',
    () => {
      const first = rows[0]
      if (openId !== undefined || writing !== null || first === undefined) return false
      open(first.id)
      return true
    },
    root,
  )
  useMailKey('undo', () => writes.undoLast(), root)
  useMailKey('help', keyboardHelp ? () => setHelp(true) : undefined, root)

  const rowAction = (run: (row: ConversationRow) => void) => (id: string) => {
    const row = rows.find((entry) => entry.id === id)
    if (row !== undefined) run(row)
  }

  /** The newest `openDraft`, for an unlock answered after the page moved. */
  const reopen = useRef<(item: Pick<OutboxItem, 'draftId'>) => Promise<void>>(async () => {})
  const openDraft = async ({ draftId }: Pick<OutboxItem, 'draftId'>): Promise<void> => {
    // A card on screen already stands where the draft would open.
    if (reopenCard(source, draftId)) return
    try {
      const draft = await source.draft.get(draftId)
      if (draft.conversationId === null) setWriting({ draftId })
      // The Reading tab draws no reply box, so the draft opens over the inbox.
      else if (reading) {
        setResumed(draft)
        go({ ...location, tab: 'inbox', conversation: draft.conversationId })
      } else open(draft.conversationId, draft)
    } catch (error) {
      if (!(error instanceof MailError) || error.code !== 'session-required') {
        notify('error', { message: 'The draft could not be read' })
        return
      }
      const locked = { message: 'The draft is locked' }
      if (unlock === undefined) notify('error', locked)
      else {
        const run = (): void => {
          void unlock().then(
            // The page may have moved while the owner was asked: open from where it is now.
            (unlocked) => (unlocked ? reopen.current({ draftId }) : undefined),
            () => notify('error', { message: 'Unlock failed' }),
          )
        }
        notify('error', { ...locked, action: { label: 'Unlock', run } })
      }
    }
  }
  reopen.current = openDraft

  /** Handed to what tracks a send: it opens from wherever the page is by then. */
  const [openSent] = useState(
    () =>
      (item: OutboxItem): void =>
        void reopen.current(item),
  )
  // How a send ended may show in Sent, Drafts, the lists and the line of unsent mail.
  const client = useQueryClient()
  useEffect(
    () => watchSends(source, () => void client.invalidateQueries({ queryKey: [MAIL] })),
    [source, client],
  )
  // A send this page did not make, such as one from before a reload, is followed too.
  useEffect(() => {
    for (const item of queued) trackSend(source, item, { onOpenDraft: openSent })
  }, [source, queued, openSent])

  /** Writes an empty mail, also over one already being written. */
  const compose = (): void => {
    newDraft.current = undefined
    setWriting((held) => ({ round: (held?.round ?? 0) + 1 }))
  }

  /**
   * The pane that holds the draft closes only once it is discarded: a refused write leaves the typed text in its
   * composer.
   */
  const discardDraft = async (draft: SavedDraft): Promise<void> => {
    if (!(await writes.discard(draft))) return
    // The page may have moved while the source answered.
    const now = latest.current
    if (now.writing !== null) {
      if (now.writing.draftId === draft.id || newDraft.current === draft.id) setWriting(null)
    } else if (
      draft.conversationId !== null &&
      draft.conversationId === now.location.conversation
    ) {
      now.open(undefined)
    }
  }

  const badge = (count = 0) => (count > 0 ? { count } : {})
  const { label } = MAILBOXES.find((entry) => entry.value === tab) ?? MAILBOXES[0]!
  const boxCounts: Partial<Record<MailTab, BoxCount>> = {
    inbox: badge(counts && counts.states.todo + counts.states.new),
    waiting: badge(counts?.states.waiting),
    snoozed: badge(counts?.states.snoozed),
    drafts: badge(drafts.length),
    sent: badge(queued.length),
    reading: { ...badge(counts?.unread.reading), max: 99 },
  }
  /** Leaves the open mail and a new one behind, as every move between boxes and accounts does. */
  const leaveFor = (next: Partial<MailLocation>): void => {
    setWriting(null)
    go({ ...location, ...next, conversation: undefined })
  }
  const openBox = (next: MailTab): void => leaveFor({ tab: next })
  const boxField = externalField<MailTab>(
    { get: () => tab, set: openBox, subscribe: () => () => {} },
    { key: 'mail-tab', kind: 'enum', fallback: 'inbox', options: MAILBOXES },
  )
  const boxMenu: ControlsSlot = {
    kind: 'controls-slot',
    count: 1,
    // On a phone the bar fades the end of its tab slot and cuts what leaves it: this space keeps the button and its
    // focus ring whole.
    render: () => (
      <span className="inline-flex py-1 ps-1 pe-4">
        <BoxMenu value={tab} counts={boxCounts} onChange={openBox} />
      </span>
    ),
  }
  const byAccount =
    accounts.data !== undefined &&
    accounts.data.length > 1 &&
    filter(
      externalField<string>(
        {
          get: () => account ?? ALL_ACCOUNTS,
          set: (next) => leaveFor({ account: next === ALL_ACCOUNTS ? undefined : next }),
          subscribe: () => () => {},
        },
        {
          key: 'mail-account',
          kind: 'enum',
          fallback: ALL_ACCOUNTS,
          options: [
            { value: ALL_ACCOUNTS, label: 'All accounts' },
            ...accounts.data.map(({ id, address }) => ({ value: id, label: address })),
          ],
        },
      ),
      'Account',
    )
  const settled = !drafting && !feed.phase.isPending && !feed.phase.isError
  const nothing = drafting
    ? drafts.length === 0
    : (settled && rows.length === 0 && onTop.length === 0) || feed.phase.isError
  const selected = openId !== undefined || (!phone && writing !== null)

  /** The Sent box, with the mail of this send open once a row holds it. */
  const viewSent = async ({ id }: OutboxItem): Promise<void> => {
    const there: MailLocation = { tab: 'sent', account }
    setWriting(null)
    go(there)
    // The source may answer before the page is drawn again.
    latest.current = { ...latest.current, location: there, writing: null }
    let row: ConversationRow | undefined
    try {
      const page = await source.list({ sent: true })
      row = page.items.find((entry) => entry.sent?.outboxIds.includes(id))
    } catch {
      // The Sent box reads the same list, and says so itself.
      return
    }
    const now = latest.current
    if (row === undefined || now.writing !== null || !samePlace(now.location, there)) return
    // A filter on another account would hide the mail.
    const narrowed = row.accountId === account ? account : undefined
    now.go({ tab: 'sent', account: narrowed, conversation: row.id })
  }

  const newMail = (held: Writing): ReactNode => (
    <Composer
      key={held.round ?? 0}
      source={source}
      mode="new"
      onDraft={(id) => {
        newDraft.current = id
      }}
      draftId={held.draftId}
      accountId={account}
      autoFocus
      unlock={unlock}
      onClose={() => setWriting(null)}
      onOpenDraft={openSent}
      onLeave={(to, item) => {
        if (to === 'sent') void viewSent(item)
        else go({ tab: 'inbox', account })
      }}
    />
  )

  const list = (): ReactNode => (
    <div
      ref={listPane}
      // Only the empty-region check reads it: a search that has found everything may end high.
      data-shot-short={
        drafting
          ? 'every unsent draft'
          : searching && settled && !feed.hasMore
            ? 'every result of the search'
            : undefined
      }
      className="flex min-h-0 flex-1 flex-col"
    >
      {unsent.map((item) => (
        <StuckLine key={item.id} item={item} onOpen={() => void openDraft(item)} />
      ))}
      {onTop.map((item) => (
        <SendingLine key={item.id} source={source} item={item} />
      ))}
      {reading && !searching && <ListsBar source={source} />}
      {searching && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <span className="text-sm font-medium">{RESULTS}</span>
          <ControlHome home="view-mode">
            <Segmented
              multiple
              size="sm"
              aria-label="Narrow the results"
              options={CHIPS.map(({ value, label }) => ({ value, label }))}
              value={chipsIn(query ?? '')}
              onValueChange={(values: string[]) => commitQuery(withChips(query ?? '', values))}
            />
          </ControlHome>
        </div>
      )}
      {drafting ? (
        <DraftList
          source={source}
          account={account}
          activeId={(held) =>
            writing !== null
              ? (writing.draftId ?? null)
              : (held.find((draft) => draft.conversationId === openId)?.id ?? null)
          }
          onOpen={(draft) => void openDraft({ draftId: draft.id })}
          onDiscard={(draft) => void discardDraft(draft)}
          now={now}
          unlock={unlock}
        />
      ) : // With a mail on its way and no row, "Nothing sent yet." would deny the line above it.
      settled && rows.length === 0 && onTop.length > 0 ? null : (
        <ConversationList
          // The list asks for more once per row count, so each tab, account and search has its own.
          key={`${tab}:${account ?? ''}:${query ?? ''}`}
          rows={rows}
          label={searching ? RESULTS : label}
          groups={tab === 'inbox' && !searching ? 'inbox' : 'none'}
          activeId={writing === null ? openId : null}
          keys
          onOpen={(id) => open(id)}
          // A sent mail is read here, not settled.
          onDone={tab === 'done' || sentTab ? undefined : rowAction(done)}
          // Search results mix the lanes, so they keep one word.
          doneLabel={archives && !searching ? 'Archive' : 'Done'}
          onSnooze={
            (archives && !searching) || sentTab
              ? undefined
              : rowAction((row) => {
                  const anchor = listPane.current?.querySelector(
                    `[data-mail-open="${CSS.escape(row.id)}"]`,
                  )
                  setSnoozing({ row, anchor: anchor ?? null })
                  setSnoozeOpen(true)
                })
          }
          hasMore={feed.hasMore}
          onLoadMore={feed.loadMore}
          now={now}
          phase={feed.phase}
          emptyText={
            searching
              ? 'Nothing found.'
              : reading && picked?.every((list) => !list.followed)
                ? 'Pick the newsletters you want to read.'
                : EMPTY[tab]
          }
        />
      )}
      {snoozing !== undefined && (
        <SnoozeMenu
          open={snoozeOpen}
          onOpenChange={setSnoozeOpen}
          anchor={snoozing.anchor}
          now={props.now}
          onSnooze={(until) => snooze(snoozing.row, until)}
        />
      )}
    </div>
  )

  const detail = (): ReactNode => {
    if (writing !== null && !phone) {
      return (
        <Pane>
          <Column label="New mail">
            <Heading level={2} size="headline">
              New mail
            </Heading>
            {newMail(writing)}
          </Column>
        </Pane>
      )
    }
    if (openId !== undefined) {
      return (
        <Pane key={openId}>
          <Reader
            id={openId}
            source={source}
            resumed={resumed?.conversationId === openId ? resumed : null}
            onResumed={() => setResumed(null)}
            writes={writes}
            unlock={unlock}
            imageOrigin={imageOrigin}
            now={now}
            onDone={done}
            onSnooze={snooze}
            onMove={move}
            onAct={apply}
            onNext={openNext}
            onOpenDraft={openSent}
            onLeaveSend={(to, item) => {
              if (to === 'sent') void viewSent(item)
              else open(undefined)
            }}
            phone={phone}
            page={root}
            reading={reading}
          />
        </Pane>
      )
    }
    // An empty or failed list says so alone, over the whole width.
    if (nothing) return null
    return (
      <div className="flex flex-1 items-center justify-center">
        {(settled || drafting) && (
          <EmptyState
            tier="section"
            bare
            icon={Mail}
            cause={drafting ? 'Choose a draft to open it.' : 'Choose a mail to read it.'}
          />
        )}
      </div>
    )
  }

  return (
    <div ref={root} className="contents">
      <Page area="mail" fill landmark>
        {bar && (
          <PageBar
            title={navigation === 'host' && !phone ? label : 'Mail'}
            {...(phone
              ? { tabs: boxMenu }
              : navigation === 'tabs' && {
                  tabs: { label: 'Mail', state: boxField, badges: boxCounts },
                })}
            {...(byAccount && { controls: filters([byAccount]) })}
            search={{
              state: externalField<string>(
                { get: () => query ?? '', set: commitQuery, subscribe: () => () => {} },
                { key: 'mail-query', kind: 'string', fallback: '' },
              ),
              label: 'Search mail',
              hint: '/',
              delay: SEARCH_DEBOUNCE_MS,
            }}
            actions={[
              {
                id: 'write',
                label: 'Write',
                // A phone's bar draws an icon alone: without one the word shows.
                ...(phone ? {} : { icon: SquarePen }),
                mobile: 'bar',
                onClick: compose,
              },
            ]}
          />
        )}
        <SplitPage
          selected={selected}
          onBack={() => (writing === null ? open(undefined) : setWriting(null))}
          backLabel="Mail"
          scroll="panes"
          resize={{ id: 'mail', initial: 368, min: 280, max: 640 }}
          list={list}
          detail={detail}
        />
      </Page>
      {phone && writing !== null && (
        <FullSheet title="New mail" onClose={() => setWriting(null)}>
          {newMail(writing)}
        </FullSheet>
      )}
      {keyboardHelp && <HelpSheet open={help} onOpenChange={setHelp} />}
    </div>
  )
}

/** A full-height sheet that is open for as long as it is mounted. */
function FullSheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}): ReactElement {
  return (
    <Sheet
      open
      present="bottom"
      fill
      snapPoints={['full']}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent title={title}>
        {/* Only the empty-region check reads it: the sheet is full height by intent, a send's card or not. */}
        <div
          data-shot-short="a full sheet, whatever it holds"
          className="flex min-h-0 flex-1 flex-col"
        >
          <ScrollArea aria-label={title}>
            <div className="px-4 py-3">{children}</div>
          </ScrollArea>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** The mail pane, whose own width decides where the context goes. */
function Pane({ children }: { children: ReactNode }): ReactElement {
  return <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
}

/** A scrolling column at the width a mail reads at. */
function Column({
  label,
  short,
  children,
}: {
  label: string
  /** Why the pane is rightly short: `basalt-ui shot detect` reads its box as filled. */
  short?: string | undefined
  children: ReactNode
}): ReactElement {
  return (
    <div data-shot-short={short} className="grid min-h-0 min-w-0 flex-1 grid-rows-1">
      <ScrollArea aria-label={label}>
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-5 @regular:px-6">
          {children}
        </div>
      </ScrollArea>
    </div>
  )
}

/** The mail with its context beside it, which a narrow pane leaves out. */
function Beside({
  children,
  context,
  short,
}: {
  children: ReactNode
  context: ReactNode
  short?: string | undefined
}): ReactElement {
  return (
    <div className="flex min-h-0 flex-1">
      <Column label="Mail" short={short}>
        {children}
      </Column>
      <div className="hidden min-h-0 w-68 shrink-0 grid-rows-1 border-s border-border @wide:grid">
        <ScrollArea aria-label="Context">
          <div className="px-4 py-5">{context}</div>
        </ScrollArea>
      </div>
    </div>
  )
}

function ReaderSkeleton({ reading }: { reading: boolean }): ReactElement {
  const context = (
    <div className="flex flex-col gap-2 text-sm">
      <Skeleton className="w-1/3" />
      <Skeleton className="w-full" />
      <Skeleton className="w-2/3" />
    </div>
  )
  const mail = (
    <div aria-busy="true" className="flex flex-col gap-4">
      <div className="text-lg">
        <Skeleton className="w-2/3" />
      </div>
      <Skeleton className="w-1/2" />
      <div className="flex flex-col gap-2 text-sm">
        <Skeleton className="w-full" />
        <Skeleton className="w-full" />
        <Skeleton className="w-3/4" />
      </div>
    </div>
  )
  if (reading) return <Column label="Mail">{mail}</Column>
  return <Beside context={context}>{mail}</Beside>
}

type ReaderProps = Pick<MailPageProps, 'source' | 'unlock' | 'imageOrigin' | 'now'> & {
  id: string
  /** Opens the draft of a mail taken back or not sent. */
  onOpenDraft: (item: OutboxItem) => void
  /** Where the owner goes from the card of a queued reply. */
  onLeaveSend: NonNullable<ComposerProps['onLeave']>
  /** The draft the reply box opens in place of the newest one. */
  resumed: Draft | null
  /** The reply box has that draft: a later opening of the mail starts from the newest one again. */
  onResumed: () => void
  writes: MailWrites
  onDone: (row: ConversationRow) => void
  onSnooze: (row: ConversationRow, until: string) => void
  onMove: (row: ConversationRow, verdict: Verdict, label: string) => void
  onAct: (row: ConversationRow, act: MoreAct) => void
  /** Opens the next mail in the list: what Out of sight does once the question is answered. */
  onNext: () => void
  /** Writing and the context open as sheets, and the context's button moves into More. */
  phone: boolean
  /** The page's root: its keys rest outside it. */
  page: RefObject<HTMLDivElement | null>
  /** A newsletter: the mail alone, with Archive and no reply, Task or context. */
  reading: boolean
}

/** One conversation: loaded, marked read once, and drawn with its context. */
function Reader({ id, ...props }: ReaderProps): ReactElement {
  const { source, writes } = props
  const result = useQuery(conversationQuery(source, id))
  const phase = shotState(result, { empty: undefined })
  const conversation = phase.data

  // Once per opening: a mail that arrives while the owner reads stays unread until they come back.
  const seen = useRef(false)
  const unread = result.data?.row.unread === true
  // An answer of an earlier opening, still being read again, decides nothing.
  const answered = result.isSuccess && !result.isFetching
  const markRead = useRef(writes.read)
  markRead.current = writes.read
  useEffect(() => {
    if (!answered || seen.current) return
    seen.current = true
    if (unread) markRead.current(id)
  }, [id, unread, answered])

  const gone = phase.error instanceof MailError && phase.error.code === 'not-found'
  if (conversation === undefined && phase.isError && !gone) {
    return (
      <Column label="Mail">
        <QueryState phase={phase} tier="section" label="this mail" />
      </Column>
    )
  }
  if (phase.isPending) return <ReaderSkeleton reading={props.reading} />
  if (gone || conversation === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState tier="section" bare icon={Mail} cause="This mail is no longer here." />
      </div>
    )
  }
  return <OpenMail conversation={conversation} {...props} />
}

const REPLY_TITLE: Record<ReplyMode, string> = {
  reply: 'Reply',
  replyAll: 'Reply all',
  forward: 'Forward',
}

type Answer = { mode: ReplyMode; draftId?: string | undefined; asked: boolean; round: number }

function OpenMail({
  conversation,
  source,
  resumed,
  onResumed,
  writes,
  unlock,
  imageOrigin,
  now,
  onDone,
  onSnooze,
  onMove,
  onAct,
  onNext,
  phone,
  page,
  onOpenDraft,
  onLeaveSend,
}: Omit<ReaderProps, 'id'> & { conversation: Conversation }): ReactElement {
  const { row, links } = conversation
  // A newsletter is only read and archived, whatever tab the mail was found on: a search lists every lane.
  const reading = row.lane === 'reading'
  const accounts = useQuery(accountsQuery(source)).data
  const sender = useQuery(senderQuery(source, row.from.address)).data ?? null
  // A new sender with no route is asked where its mail goes, on each of its mails until one choice is made.
  const question =
    sender !== null && sender.isNew && sender.undecided ? (
      <Screener
        name={named(row.from.name) ?? row.from.address}
        onRoute={(route) => {
          void writes.route(sender.address, route, sender.route)
          if (route === 'hidden') onNext()
        }}
      />
    ) : null
  const replyBox = useRef<HTMLDivElement>(null)
  const [answer, setAnswer] = useState<Answer>(() => ({ mode: 'reply', asked: false, round: 0 }))

  // A draft opened from the outbox line while its mail is on screen takes the reply box too.
  const [taken, setTaken] = useState<Draft | null>(null)
  if (resumed !== taken) {
    setTaken(resumed)
    if (resumed !== null && resumed.mode !== 'new') {
      setAnswer({ mode: resumed.mode, draftId: resumed.id, asked: true, round: answer.round + 1 })
    }
  }

  const settleResumed = useRef(onResumed)
  settleResumed.current = onResumed
  useEffect(() => {
    if (resumed !== null) settleResumed.current()
  }, [resumed])

  const reply = (mode: ReplyMode): void => {
    const box = replyBox.current
    // A card in the reply box has no text to focus: a reply starts a new one.
    if (mode === answer.mode && !phone && !box?.querySelector('[data-slot="sent-card"]')) {
      box?.querySelector<HTMLElement>('[role="textbox"]')?.focus()
    } else setAnswer({ mode, asked: true, round: answer.round + 1 })
  }

  const closeReply = (): void => setAnswer({ mode: 'reply', asked: false, round: answer.round + 1 })

  const makeTask = writes.task
  const canTask = !reading && makeTask !== undefined && !links.some((link) => link.kind === 'task')
  const canDone = isOpen(row)
  const [snoozing, setSnoozing] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  useMailKey('done', canDone ? () => onDone(row) : undefined, page)
  useMailKey('reply', reading ? undefined : () => reply('reply'), page)
  useMailKey('replyAll', reading ? undefined : () => reply('replyAll'), page)
  useMailKey('forward', reading ? undefined : () => reply('forward'), page)
  useMailKey('task', canTask ? () => void makeTask(row) : undefined, page)
  useMailKey('snooze', row.state === null ? undefined : () => setSnoozing(true), page)
  useMailKey('move', () => setMoreOpen(true), page)

  const context = (
    <ContextColumn
      conversation={conversation}
      asked={question !== null}
      sender={sender}
      onRoute={
        sender === null || question !== null
          ? undefined
          : (route) => void writes.route(sender.address, route, sender.route)
      }
    />
  )

  const composer = (
    <Composer
      key={answer.round}
      source={source}
      mode={answer.mode}
      conversation={conversation}
      draftId={answer.draftId}
      autoFocus={answer.asked}
      unlock={unlock}
      onClose={closeReply}
      onOpenDraft={onOpenDraft}
      onLeave={onLeaveSend}
    />
  )

  const mail = (
    <>
      {question}
      <ConversationView
        conversation={conversation}
        headingLevel={2}
        me={accounts?.find((account) => account.id === row.accountId)?.address}
        onReply={reading ? undefined : reply}
        onDone={canDone ? () => onDone(row) : undefined}
        doneLabel={isArchived(row) ? 'Archive' : 'Done'}
        onSnooze={row.state === null ? undefined : (until) => onSnooze(row, until)}
        onShowImages={(message) => void writes.showImages(message.from.address)}
        imageOrigin={imageOrigin}
        now={now}
        keys
        snoozing={snoozing}
        onSnoozingChange={setSnoozing}
        // A phone's row has no width for it: there Task sits in More.
        onTask={!phone && canTask ? () => void makeTask(row) : undefined}
        more={
          <>
            <MoreMenu
              row={row}
              open={moreOpen}
              onOpenChange={setMoreOpen}
              onMove={(verdict, label) => onMove(row, verdict, label)}
              onAct={(act) => onAct(row, act)}
              onTask={phone && canTask ? () => void makeTask(row) : undefined}
              onContext={phone && !reading ? () => setContextOpen(true) : undefined}
              iconOnly={phone}
            />
            {!phone && !reading && (
              <span className="inline-flex @wide:hidden">
                <Sheet>
                  <SheetTrigger render={<Button variant="secondary" />}>
                    <PanelRight />
                    Context
                  </SheetTrigger>
                  <SheetContent title="Context">{context}</SheetContent>
                </Sheet>
              </span>
            )}
          </>
        }
        reply={phone || reading ? undefined : <div ref={replyBox}>{composer}</div>}
      />
      {phone && answer.asked && (
        <FullSheet title={REPLY_TITLE[answer.mode]} onClose={closeReply}>
          {composer}
        </FullSheet>
      )}
      {phone && contextOpen && (
        <FullSheet title="Context" onClose={() => setContextOpen(false)}>
          {context}
        </FullSheet>
      )}
    </>
  )
  // Only the empty-region check reads it: a phone shows the latest mail alone, and it may end high.
  const short = conversation.messages.length === 1 ? 'one mail alone' : 'the latest mail alone'
  if (reading) {
    return (
      <Column label="Mail" short={short}>
        {mail}
      </Column>
    )
  }
  return (
    <Beside context={context} short={short}>
      {mail}
    </Beside>
  )
}
