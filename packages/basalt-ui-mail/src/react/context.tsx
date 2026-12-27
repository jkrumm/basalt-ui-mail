/**
 * `ContextColumn`: the side of a conversation read beside its mail. Four sections, each drawn only when it has something:
 * In short (the ask, else the summary), Facts, Linked (the conversation's links, and Make a task where no task is linked)
 * and the sender with the route the owner set and a menu to change it. It takes the conversation and callbacks and fetches nothing.
 */
import type { ReactElement } from 'react'
import { Facts, Section } from 'basalt-ui/page'
import { Button } from 'basalt-ui/ui/button'
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from 'basalt-ui/ui/menu'
import type { Conversation, Sender } from '../core/types.js'
import { named } from './text.js'
import { ROUTE } from './screener.js'
import type { Route } from './screener.js'

export type ContextColumnProps = {
  conversation: Conversation
  /** The question about this sender's route is up above the mail: the route line says so, not repeats it. */
  asked?: boolean | undefined
  /** The sender's route, as the owner set it; null where the sender has none. */
  sender: Sender | null
  /** Makes a task of the conversation. Omit it, or link a task, and the action is absent. */
  onTask?: (() => void) | undefined
  /** Where the owner sends this sender's mail from now on. Omit it and the route has no Change. */
  onRoute?: ((route: Route) => void) | undefined
}

/** The route line of the sender: where its mail goes, else that the question above is asked or still open. */
function routeLine(route: Route | null, asked: boolean): string {
  if (route !== null) return `Goes to ${ROUTE[route]}`
  return asked ? 'Asked above' : 'Where their mail goes is not decided'
}

export function ContextColumn({
  conversation,
  asked = false,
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
        <Section title="In short" headingLevel={3}>
          <p className="m-0 max-w-prose text-sm/6 text-foreground">{shortText}</p>
        </Section>
      )}
      {facts.length > 0 && (
        <Section title="Facts" headingLevel={3}>
          <Facts rows={facts} layout="stacked" columns={2} />
        </Section>
      )}
      {(links.length > 0 || makeTask) && (
        <Section title="Linked" headingLevel={3}>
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
      <Section title="Sender" headingLevel={3}>
        <p className="m-0 text-sm text-foreground">{named(from.name) ?? from.address}</p>
        <p className="m-0 text-xs text-muted-foreground">{routeLine(route, asked)}</p>
        {onRoute !== undefined && (
          <Menu>
            <MenuTrigger render={<Button variant="secondary" size="sm" className="self-start" />}>
              {route === null ? 'Decide' : 'Change'}
            </MenuTrigger>
            <MenuContent>
              <MenuRadioGroup value={route} onValueChange={(next) => onRoute(next as Route)}>
                {Object.entries(ROUTE).map(([value, label]) => (
                  <MenuRadioItem key={value} value={value}>
                    {label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        )}
      </Section>
    </aside>
  )
}
