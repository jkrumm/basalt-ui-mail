/**
 * The demo: `MailPage` over a memory source filled with invented mail. The address holds where the reader is, `?tab`,
 * `?c` (the open conversation) and `?q` (a search); `?c=first` opens the first one listed. `?send=failed` or
 * `?send=unconfirmed` makes every mail sent end that way.
 */
import './index.css'
import { LucideProvider } from 'lucide-react'
import { ToastHost } from 'basalt-ui/page'
import { StrictMode, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemorySource } from 'basalt-ui-mail/core'
import type { ListOptions } from 'basalt-ui-mail/core'
import { MailPage } from 'basalt-ui-mail/react'
import type { MailLocation, MailTab } from 'basalt-ui-mail/react'
import { seedMail } from 'basalt-ui-mail/seed'

const send = new URLSearchParams(window.location.search).get('send')

const source = createMemorySource({
  data: seedMail({ now: new Date() }),
  outcome: send === 'failed' || send === 'unconfirmed' ? send : 'sent',
})

/** What each tab lists, in its order. */
const LISTED: Record<MailTab, ListOptions[]> = {
  inbox: [{ state: 'todo' }, { state: 'new' }],
  waiting: [{ state: 'waiting' }],
  snoozed: [{ state: 'snoozed' }],
  // Unsent mail, not conversations: there is no first one to open.
  drafts: [],
  sent: [{ sent: true }],
  reading: [{ lane: 'reading' }],
  done: [{ state: 'done' }],
}

const isTab = (value: string | null): value is MailTab => value !== null && value in LISTED

async function firstListed(tab: MailTab): Promise<string | undefined> {
  for (const options of LISTED[tab]) {
    const { items } = await source.list({ ...options, limit: 1 })
    if (items[0] !== undefined) return items[0].id
  }
  return undefined
}

async function readAddress(): Promise<MailLocation> {
  const params = new URLSearchParams(window.location.search)
  const tab = params.get('tab')
  const place: MailLocation = {
    tab: isTab(tab) ? tab : 'inbox',
    query: params.get('q') ?? undefined,
  }
  const open = params.get('c') ?? undefined
  return { ...place, conversation: open === 'first' ? await firstListed(place.tab) : open }
}

/** Keeps every other parameter of the address. */
function writeAddress({ tab, conversation, query }: MailLocation): void {
  const url = new URL(window.location.href)
  if (tab === 'inbox') url.searchParams.delete('tab')
  else url.searchParams.set('tab', tab)
  if (query === undefined || query === '') url.searchParams.delete('q')
  else url.searchParams.set('q', query)
  if (conversation === undefined) url.searchParams.delete('c')
  else url.searchParams.set('c', conversation)
  window.history.pushState(null, '', url)
}

let tasks = 0

async function createTask({ subject }: { subject: string }) {
  tasks += 1
  return { ref: `task-${tasks}`, href: `#task-${tasks}`, title: subject }
}

function Demo({ start }: { start: MailLocation }): ReactElement {
  const [location, setLocation] = useState(start)
  useEffect(() => {
    const onBack = (): void => void readAddress().then(setLocation)
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
  return (
    <div className="flex h-dvh flex-col">
      <div data-shot="mail" className="min-h-0 flex-1">
        <MailPage
          source={source}
          location={location}
          onLocationChange={(next) => {
            writeAddress(next)
            setLocation(next)
          }}
          createTask={createTask}
        />
      </div>
      <p className="border-t border-border px-4 py-2 text-center text-xs text-muted-foreground">
        A demo: the mail is invented and nothing is sent.
      </p>
    </div>
  )
}

const root = document.getElementById('root')
if (root === null) throw new Error('index.html has no #root')

const start = await readAddress()
createRoot(root).render(
  <StrictMode>
    <LucideProvider size={16} strokeWidth={1.5} absoluteStrokeWidth>
      <Demo start={start} />
      <ToastHost />
    </LucideProvider>
  </StrictMode>,
)
