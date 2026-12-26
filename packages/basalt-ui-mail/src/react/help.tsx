/** The keyboard shortcuts of the mail page, for a host that has no shortcut list of its own. */
import type { ReactElement } from 'react'
import { Kbd } from 'basalt-ui/ui/kbd'
import { Sheet, SheetContent } from 'basalt-ui/ui/sheet'
import { MAIL_KEYS } from './keys.js'

export function HelpSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): ReactElement {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title="Keyboard shortcuts">
        <ul className="flex flex-col">
          {Object.entries(MAIL_KEYS).map(([id, { cap, name }]) => (
            <li key={id} className="flex items-center gap-3 py-1 text-sm">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <Kbd>{cap}</Kbd>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )
}
