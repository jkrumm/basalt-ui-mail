/**
 * `MoreMenu`: what else the open mail takes. The "Move to" targets correct the verdict on where it belongs, so they
 * come first: the menu opened by key starts on them.
 */
import type { ReactElement } from 'react'
import { Ellipsis } from 'lucide-react'
import { Button } from 'basalt-ui/ui/button'
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from 'basalt-ui/ui/menu'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import type { ConversationRow, Lane, State } from '../core/types.js'
import { keyed } from './keys.js'

export type Verdict = { lane?: Lane; state?: State }

/** An act of the menu that is no move. */
export type MoreAct = { type: 'unread' | 'star' | 'unstar' | 'trash' | 'spam' }

const TARGETS: { label: string; verdict: Verdict }[] = [
  { label: 'To do', verdict: { lane: 'people', state: 'todo' } },
  { label: 'New', verdict: { lane: 'people', state: 'new' } },
  { label: 'Waiting for them', verdict: { lane: 'people', state: 'waiting' } },
  { label: 'Reading', verdict: { lane: 'reading' } },
  { label: 'Records', verdict: { lane: 'records' } },
  { label: 'Out of sight', verdict: { lane: 'noise' } },
]

export type MoreMenuProps = {
  row: ConversationRow
  open: boolean
  onOpenChange: (open: boolean) => void
  onMove: (verdict: Verdict, label: string) => void
  onAct: (act: MoreAct) => void
  /** Makes a task of the mail. Omit it and there is no Task. */
  onTask?: (() => void) | undefined
  /** Shows the mail's context, where no button for it fits. Omit it and there is no Context. */
  onContext?: (() => void) | undefined
  /** Draws the trigger as its glyph alone, where the action row has no room for the word. */
  iconOnly?: boolean | undefined
}

export function MoreMenu({
  row,
  open,
  onOpenChange,
  onMove,
  onAct,
  onTask,
  onContext,
  iconOnly = false,
}: MoreMenuProps): ReactElement {
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <Tooltip label={keyed('Move to and more', 'move')}>
        <span className="inline-flex">
          <MenuTrigger
            render={
              iconOnly ? (
                <Button variant="secondary" shape="icon" aria-label="More" />
              ) : (
                <Button variant="secondary" />
              )
            }
          >
            <Ellipsis />
            {iconOnly ? null : 'More'}
          </MenuTrigger>
        </span>
      </Tooltip>
      <MenuContent>
        <MenuGroup label="Move to">
          {TARGETS.map(({ label, verdict }) => (
            <MenuItem key={label} onClick={() => onMove(verdict, label)}>
              {label}
            </MenuItem>
          ))}
        </MenuGroup>
        <MenuSeparator />
        {onTask !== undefined && <MenuItem onClick={onTask}>Task</MenuItem>}
        {onContext !== undefined && <MenuItem onClick={onContext}>Context</MenuItem>}
        <MenuItem onClick={() => onAct({ type: 'unread' })}>Mark unread</MenuItem>
        <MenuItem onClick={() => onAct({ type: row.starred ? 'unstar' : 'star' })}>
          {row.starred ? 'Unstar' : 'Star'}
        </MenuItem>
        <MenuItem onClick={() => onAct({ type: 'trash' })}>Trash</MenuItem>
        <MenuItem onClick={() => onAct({ type: 'spam' })}>Spam</MenuItem>
      </MenuContent>
    </Menu>
  )
}
