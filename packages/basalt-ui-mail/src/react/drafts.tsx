/**
 * The Drafts tab: every unsent mail as a row of recipients, subject, first words, account and the time it was last
 * changed, with Discard. A draft that could not be read is said so, never drawn as an empty tab.
 */
import type { ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { MailItem, MailListProps } from 'basalt-ui/cards'
import { MailList } from 'basalt-ui/cards'
import { shotState } from 'basalt-ui/data'
import { VirtualList } from 'basalt-ui/ui/virtual-list'
import { snippetOf } from '../core/snippet.js'
import { MailError } from '../core/source.js'
import type { MailSource } from '../core/source.js'
import type { MailAccount, SavedDraft } from '../core/types.js'
import { accountsQuery, draftsQuery } from '../queries/index.js'
import { UnreadDraft } from './composer.js'
import { iconAction } from './list.js'
import { named } from './text.js'

const SNIPPET = 200

const DiscardIcon = iconAction(
  'Discard',
  <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" />,
)

function toItem(draft: SavedDraft, accounts: readonly MailAccount[]): MailItem {
  const recipients = [...draft.to, ...draft.cc, ...draft.bcc]
    .map((entry) => named(entry.name) ?? entry.address)
    .join(', ')
  const account = accounts.find((entry) => entry.id === draft.accountId)
  return {
    id: draft.id,
    from: { name: recipients === '' ? 'No recipient' : recipients },
    subject: named(draft.subject) ?? '(no subject)',
    snippet: snippetOf({ text: draft.text, quoted: [] }, SNIPPET),
    at: new Date(draft.updatedAt),
    ...(account !== undefined && { entity: { label: account.address } }),
  }
}

/** The drafts written from an account, or all of them without one. */
export const draftsFrom = (
  drafts: readonly SavedDraft[],
  account: string | undefined,
): SavedDraft[] => drafts.filter((draft) => account === undefined || draft.accountId === account)

export type DraftListProps = {
  source: MailSource
  /** Lists only the drafts written from this account. */
  account?: string | undefined
  /** The draft shown in the mail pane. */
  activeId: (drafts: readonly SavedDraft[]) => string | null
  onOpen: (draft: SavedDraft) => void
  onDiscard: (draft: SavedDraft) => void
  now: Date | number
  unlock?: (() => Promise<boolean>) | undefined
}

export function DraftList({
  source,
  account,
  activeId,
  onOpen,
  onDiscard,
  now,
  unlock,
}: DraftListProps): ReactElement {
  // A read refused while locked is asked again each time the tab is opened.
  const result = useQuery({ ...draftsQuery(source), refetchOnMount: 'always' })
  const accounts = useQuery(accountsQuery(source)).data ?? []
  const phase: MailListProps['phase'] & { data?: SavedDraft[] | undefined } = shotState(result, {
    empty: [],
  })
  const drafts = draftsFrom(phase.data ?? [], account)
  const find = (id: string, run: (draft: SavedDraft) => void): void => {
    const draft = drafts.find((entry) => entry.id === id)
    if (draft !== undefined) run(draft)
  }

  // Rows already read stay; with none to show, a failed read is its own state.
  if (phase.isError && drafts.length === 0) {
    const locked = phase.error instanceof MailError && phase.error.code === 'session-required'
    return (
      <UnreadDraft
        slot="mail-drafts-unread"
        className="flex items-center gap-2 px-4 py-3 text-sm"
        text={locked ? 'The drafts are locked' : 'The drafts could not be read'}
        unlock={locked ? unlock : undefined}
        again={() => void result.refetch()}
      />
    )
  }

  return (
    <MailList
      label="Drafts"
      items={drafts.map((draft) => toItem(draft, accounts))}
      now={now}
      active={activeId(drafts)}
      onActiveChange={(id) => find(id, onOpen)}
      actions={[
        {
          id: 'discard',
          label: 'Discard',
          icon: DiscardIcon,
          run: (item) => find(item.id, onDiscard),
        },
      ]}
      phase={phase}
      empty={{ cause: 'No drafts.' }}
      virtual={VirtualList}
    />
  )
}
