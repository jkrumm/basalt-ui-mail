/**
 * `Screener`: the question above the mail of a new sender the owner has not decided about. It asks where that sender's
 * mail goes, in four places, and says what a choice does; the caller writes the choice. It fetches nothing.
 */
import type { ReactElement } from 'react'
import { Archive, BookOpen, EyeOff, ListTodo } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from 'basalt-ui/ui/button'
import { Card } from 'basalt-ui/ui/card'
import type { Sender } from '../core/types.js'

export type Route = NonNullable<Sender['route']>

/** The places a sender's mail can go, with the words the owner reads for each. */
export const ROUTE: Record<Route, string> = {
  todo: 'To do',
  reading: 'Reading',
  records: 'Records',
  hidden: 'Out of sight',
}

const ICON: Record<Route, LucideIcon> = {
  todo: ListTodo,
  reading: BookOpen,
  records: Archive,
  hidden: EyeOff,
}

export type ScreenerProps = {
  /** The sender's name, or its address where the mail gave none. */
  name: string
  onRoute: (route: Route) => void
}

export function Screener({ name, onRoute }: ScreenerProps): ReactElement {
  return (
    <section aria-label="Screener" data-slot="screener">
      <Card fill={false}>
        <div className="flex flex-col gap-3 p-4">
          <p className="m-0 text-sm text-foreground">
            New sender {name}. Where should their mail go?
          </p>
          <p className="m-0 text-xs text-muted-foreground">
            Applies to every later mail from them.
          </p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(ROUTE) as Route[]).map((route) => {
              const Icon = ICON[route]
              return (
                <Button key={route} variant="secondary" size="sm" onClick={() => onRoute(route)}>
                  <Icon />
                  {ROUTE[route]}
                </Button>
              )
            })}
          </div>
        </div>
      </Card>
    </section>
  )
}
