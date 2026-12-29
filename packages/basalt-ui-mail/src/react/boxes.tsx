/**
 * The mailboxes of `MailPage` in their order, each with its name and icon, and the menu a phone's bar picks one from.
 */
import type { ReactElement } from 'react'
import {
  AlarmClock,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  FilePen,
  Hourglass,
  Inbox,
  Mails,
  Send,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from 'basalt-ui/ui/button'
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from 'basalt-ui/ui/menu'
import type { MailTab } from './use-mail.js'

export type Mailbox = { value: MailTab; label: string; icon: LucideIcon }

/** Every box of the page in its order. A host with `navigation="host"` draws its own navigation from it. */
export const MAILBOXES: readonly Mailbox[] = [
  { value: 'inbox', label: 'Inbox', icon: Inbox },
  { value: 'updates', label: 'Updates', icon: Bell },
  { value: 'reading', label: 'Reading', icon: BookOpen },
  { value: 'waiting', label: 'Waiting', icon: Hourglass },
  { value: 'snoozed', label: 'Snoozed', icon: AlarmClock },
  { value: 'drafts', label: 'Drafts', icon: FilePen },
  { value: 'sent', label: 'Sent', icon: Send },
  { value: 'done', label: 'Done', icon: Check },
  { value: 'all', label: 'Everything', icon: Mails },
]

/** A box's count, drawn as `99+` above its `max`. */
export type BoxCount = { count?: number; max?: number }

export type BoxMenuProps = {
  value: MailTab
  counts: Partial<Record<MailTab, BoxCount>>
  onChange: (box: MailTab) => void
}

const countText = ({ count = 0, max = Infinity }: BoxCount): string =>
  count > max ? `${max}+` : String(count)

/** One button with the open box's name, which lists every box with its icon and count. */
export function BoxMenu({ value, counts, onChange }: BoxMenuProps): ReactElement {
  const open = MAILBOXES.find((box) => box.value === value)
  return (
    <Menu>
      <MenuTrigger render={<Button variant="secondary" aria-label={`Mailbox: ${open?.label}`} />}>
        {open?.label}
        <ChevronDown />
      </MenuTrigger>
      <MenuContent>
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as MailTab)}>
          {MAILBOXES.map(({ value: box, label, icon: Icon }) => {
            const count = counts[box]
            return (
              <MenuRadioItem key={box} value={box}>
                <Icon />
                <span className="flex-1">{label}</span>
                {count?.count !== undefined && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {countText(count)}
                  </span>
                )}
                {/* The open box ends in a dot: its place is kept, so the counts line up. */}
                {box !== value && <span aria-hidden="true" className="size-icon" />}
              </MenuRadioItem>
            )
          })}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  )
}
