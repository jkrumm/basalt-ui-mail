/**
 * The Reading tab's own part: the button above its rows and the sheet where the owner picks which of the newsletters
 * he receives he reads. A followed list's mail is in the tab, any other's is not; the source decides what a list is.
 */
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Newspaper } from 'lucide-react'
import { notify } from 'basalt-ui'
import { shotState } from 'basalt-ui/data'
import { ControlHome } from 'basalt-ui/controls'
import { DividedItem, DividedList, QueryState } from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import { ScrollArea } from 'basalt-ui/ui/scroll-area'
import { Sheet, SheetContent } from 'basalt-ui/ui/sheet'
import { Switch } from 'basalt-ui/ui/switch'
import type { MailSource } from '../core/source.js'
import type { MailingList } from '../core/types.js'
import { MAIL, listsQuery } from '../queries/index.js'
import { named } from './text.js'

const TITLE = 'Newsletters you receive'

/** Followed lists first, then the ones that send the most. */
const ranked = (lists: readonly MailingList[]): MailingList[] =>
  lists.toSorted(
    (a, b) =>
      Number(b.followed) - Number(a.followed) ||
      b.count30d - a.count30d ||
      a.name.localeCompare(b.name),
  )

export function ListsBar({ source }: { source: MailSource }): ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex shrink-0 border-b border-border px-4 py-2">
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Newspaper />
        Lists
      </Button>
      {open && <ListsSheet source={source} onClose={() => setOpen(false)} />}
    </div>
  )
}

function ListsSheet({
  source,
  onClose,
}: {
  source: MailSource
  onClose: () => void
}): ReactElement {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent title={TITLE}>
        <ScrollArea aria-label={TITLE}>
          <Lists source={source} />
        </ScrollArea>
      </SheetContent>
    </Sheet>
  )
}

function Lists({ source }: { source: MailSource }): ReactElement {
  const client = useQueryClient()
  const query = listsQuery(source)
  const phase = shotState(useQuery(query))
  const lists = phase.data
  // The order the sheet opened with: a switched row must not move from under the pointer.
  const [order, setOrder] = useState<string[]>()
  if (order === undefined && lists !== undefined) setOrder(ranked(lists).map((list) => list.id))

  const follow = async (id: string, followed: boolean): Promise<void> => {
    await client.cancelQueries(query)
    client.setQueryData(query.queryKey, (held) =>
      held?.map((list) => (list.id === id ? { ...list, followed } : list)),
    )
    try {
      await source.lists.follow(id, followed)
    } catch {
      notify('error', { message: followed ? 'Not followed' : 'Not unfollowed' })
    }
    // After either answer: the lists, and the mail they move in and out of the tab.
    await Promise.all([
      client.invalidateQueries(query),
      client.invalidateQueries({ queryKey: [MAIL, 'list'] }),
    ])
  }

  if (lists === undefined) return <QueryState phase={phase} tier="section" label="the lists" />
  if (lists.length === 0) return <p className="text-sm text-muted-foreground">None yet.</p>

  const byId = new Map(lists.map((list) => [list.id, list]))
  const shown = [
    ...(order ?? []).flatMap((id) => byId.get(id) ?? []),
    ...lists.filter((list) => order?.includes(list.id) === false),
  ]
  return (
    <DividedList>
      {shown.map((list) => {
        const name = named(list.name) ?? list.id
        return (
          <DividedItem key={list.id} className="flex items-center gap-3">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {`${list.count30d} ${list.count30d === 1 ? 'mail' : 'mails'} in 30 days`}
              </span>
            </span>
            {/* The switch sends a request and stores nothing: the source holds what is followed. */}
            <div className="shrink-0">
              <ControlHome home="command">
                <Switch
                  aria-label={name}
                  checked={list.followed}
                  onCheckedChange={(followed) => void follow(list.id, followed)}
                />
              </ControlHome>
            </div>
          </DividedItem>
        )
      })}
    </DividedList>
  )
}
