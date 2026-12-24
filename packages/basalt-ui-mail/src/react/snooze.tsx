/**
 * `SnoozeMenu`: a popover with three presets (Tonight, Tomorrow, Next week Monday) and a `DateTimePicker` for any
 * other moment. It holds its open state with the caller and takes the clock as `now`, so the presets read the same on a
 * fixed clock. A picked moment leaves as `onSnooze` with `toISOString()` of its local wall time.
 */
import { useState } from 'react'
import type { ReactElement } from 'react'
import { Button } from 'basalt-ui/ui/button'
import type { LocalDateTime } from 'basalt-ui/ui/date-picker'
import { DateTimePicker } from 'basalt-ui/ui/date-picker'
import { Popover, PopoverContent } from 'basalt-ui/ui/popover'
import type { PopoverContentProps } from 'basalt-ui/ui/popover'

export type SnoozeMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The element the popover sits against. Omit it and the popover is placed by the page's default. */
  anchor?: PopoverContentProps['anchor']
  /** The reading clock: the presets and the picker's floor. Default the current time. */
  now?: Date | number | undefined
  /** The picked moment as an ISO 8601 instant of its local wall time. */
  onSnooze: (until: string) => void
}

type Preset = { label: string; at: Date }

const pad = (n: number): string => String(n).padStart(2, '0')

/** A moment as the local wall time the picker takes: `YYYY-MM-DDTHH:mm`. */
function wallTime(at: Date): LocalDateTime {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  return `${day}T${pad(at.getHours())}:${pad(at.getMinutes())}` as LocalDateTime
}

/** The local wall time a picker value names. */
function fromWallTime(value: LocalDateTime): Date {
  const [day = '', time = ''] = value.split('T')
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number)
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  return new Date(year, month - 1, date, hour, minute)
}

/** The presets a clock offers: Tonight until 17:00, Tomorrow, and the Monday after this one. */
export function presetsAt(now: Date): Preset[] {
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  const toMonday = (1 - now.getDay() + 7) % 7 || 7
  const presets: Preset[] = []
  if (now.getHours() < 17) presets.push({ label: 'Tonight 18:00', at: new Date(y, m, d, 18, 0) })
  presets.push({ label: 'Tomorrow 08:00', at: new Date(y, m, d + 1, 8, 0) })
  presets.push({ label: 'Next week Monday 08:00', at: new Date(y, m, d + toMonday, 8, 0) })
  return presets
}

export function SnoozeMenu({
  open,
  onOpenChange,
  anchor,
  now,
  onSnooze,
}: SnoozeMenuProps): ReactElement {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} aria-label="Snooze until" className="w-72">
        <SnoozeChoices now={now} onSnooze={onSnooze} onDone={() => onOpenChange(false)} />
      </PopoverContent>
    </Popover>
  )
}

type ChoicesProps = Pick<SnoozeMenuProps, 'now' | 'onSnooze'> & { onDone: () => void }

/** Mounted with the popover, so each opening reads the clock once and keeps it while open. */
export function SnoozeChoices({ now, onSnooze, onDone }: ChoicesProps): ReactElement {
  const [clock] = useState(() => (now === undefined ? new Date() : new Date(now)))
  const pick = (moment: Date): void => {
    onSnooze(moment.toISOString())
    onDone()
  }
  return (
    <div className="flex flex-col gap-3 p-3">
      {presetsAt(clock).map((preset) => (
        <Button
          key={preset.label}
          variant="secondary"
          size="sm"
          className="justify-start"
          onClick={() => pick(preset.at)}
        >
          {preset.label}
        </Button>
      ))}
      <DateTimePicker
        aria-label="Another time"
        min={wallTime(clock)}
        onValueChange={(value) => pick(fromWallTime(value))}
      />
    </div>
  )
}
