/**
 * `ContextColumn`: the side of a conversation read beside its mail. Four sections, each drawn only when it has something:
 * In short (the ask, else the summary), Facts, Linked (the conversation's links, and Make a task where no task is linked)
 * and the sender with the route the owner set and Change. It takes the conversation and callbacks and fetches nothing.
 */
import type { ReactElement } from 'react'
import { Facts, Section } from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import type { Conversation, Sender } from '../core/types.js'

export type ContextColumnProps = {
  conversation: Conversation
  /** The sender's route, as the owner set it; null where the sender has none. */
  sender: Sender | null
  /** Makes a task of the conversation. Omit it, or link a task, and the action is absent. */
  onTask?: (() => void) | undefined
  /** The owner changes where this sender's mail goes. The caller opens its own chooser. */
  onRoute: () => void
}

const ROUTE: Record<NonNullable<Sender['route']>, string> = {
  todo: 'To do',
  reading: 'Reading',
  records: 'Records',
  hidden: 'Out of sight',
}

/** The trimmed text, or null where it is absent or blank. */
function named(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

export function ContextColumn({
  conversation,
  sender,
  onTask,
  onRoute,
}: ContextColumnProps): ReactElement {
  const { insight, from } = conversation.row
  const shortText = named(insight?.ask) ?? named(insight?.summary)
  const facts = insight?.facts ?? []
  const links = conversation.links
  const makeTask = onTask !== undefined && !links.some((link) => link.kind === 'task')
  const route = sender?.route ?? null

  return (
    <aside aria-label="Context" data-slot="context-column" className="flex min-w-0 flex-col gap-6">
      {shortText !== null && (
        <Section title="In short">
          <p className="m-0 max-w-prose text-sm/6 text-foreground">{shortText}</p>
        </Section>
      )}
      {facts.length > 0 && (
        <Section title="Facts">
          <Facts rows={facts} />
        </Section>
      )}
      {(links.length > 0 || makeTask) && (
        <Section title="Linked">
          {links.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {links.map((link) => (
                <li key={`${link.kind}:${link.ref}`} className="min-w-0 truncate text-sm">
                  <a href={link.href} className="text-foreground underline underline-offset-2">
                    {named(link.title) ?? link.ref}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {makeTask && (
            <Button variant="secondary" size="sm" className="self-start" onClick={onTask}>
              Make a task
            </Button>
          )}
        </Section>
      )}
      <Section title="Sender">
        <p className="m-0 text-sm text-foreground">{named(from.name) ?? from.address}</p>
        <p className="m-0 text-xs text-muted-foreground">
          {route === null ? 'Not decided' : `Goes to ${ROUTE[route]}`}
        </p>
        <Button variant="secondary" size="sm" className="self-start" onClick={onRoute}>
          Change
        </Button>
      </Section>
    </aside>
  )
}
