/**
 * One recipient field (To, Cc, Bcc): chips for the chosen addresses, suggestions from `contacts(query)` after two
 * letters, chosen by keyboard or pointer, and any typed address. A basalt `Combobox`, as `TagInput` offers no
 * suggestions.
 */
import { useRef } from 'react'
import type { ReactElement } from 'react'
import { Combobox } from 'basalt-ui/ui/combobox'
import type { MailSource } from '../core/source.js'
import type { Address } from '../core/types.js'
import { named } from './text.js'

export type RecipientsProps = {
  label: string
  source: MailSource
  value: readonly Address[]
  onChange: (value: Address[]) => void
  /** What stands in the field and is no chip yet; a send takes it or refuses. */
  onTyped: (text: string) => void
  /** Text the owner chose to add that is no address. */
  onInvalid: (text: string) => void
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+$/

/** The typed text as an address, `a@b.c` or `Name <a@b.c>`; null where it is none. */
export function parseAddress(text: string): Address | null {
  const trimmed = text.trim().replace(/[,;]$/, '')
  const match = /^(.*?)<([^<>]*)>$/.exec(trimmed)
  const address = (match?.[2] ?? trimmed).trim()
  if (!ADDRESS.test(address)) return null
  return { name: named(match?.[1]?.replaceAll('"', '')), address }
}

export function Recipients({
  label,
  source,
  value,
  onChange,
  onTyped,
  onInvalid,
}: RecipientsProps): ReactElement {
  /** The names suggestions came with, to label chips and keep them on the draft. */
  const names = useRef(new Map<string, string | null>())
  const typed = useRef('')
  for (const entry of value) names.current.set(entry.address, entry.name)

  const keep = (text: string): void => {
    typed.current = text
    onTyped(text)
  }
  const change = (chosen: readonly string[]): void => {
    keep('')
    // A source's address stands as it is; typed text must read as one, or it would be mailed to.
    const addresses = chosen.filter((entry) => names.current.has(entry) || ADDRESS.test(entry))
    const invalid = chosen.find((entry) => !addresses.includes(entry))
    onChange(addresses.map((address) => ({ name: names.current.get(address) ?? null, address })))
    if (invalid !== undefined) onInvalid(invalid)
  }
  const create = (text: string): string => {
    const parsed = parseAddress(text)
    if (parsed === null) return text.trim()
    names.current.set(parsed.address, parsed.name)
    return parsed.address
  }

  return (
    <div
      className="flex min-w-0 items-start gap-2"
      // The input's own edits, an emptied field included; the combobox's clearing of it on close is none.
      onInput={(event) => keep((event.target as HTMLInputElement).value)}
      // An address typed in full and left in the field is taken, not dropped.
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        // Text that is no address stays noted, so that a send says so.
        const parsed = parseAddress(typed.current)
        if (parsed === null) return
        keep('')
        if (value.some((entry) => entry.address === parsed.address)) return
        onChange([...value, parsed])
      }}
    >
      <span className="w-8 shrink-0 pt-1.5 text-sm text-muted-foreground">{label}</span>
      {/* oxlint-disable-next-line basalt/control-home -- a mail's recipient field, neither a filter nor a FormField value: no basalt-ui gap */}
      <Combobox<string, true>
        multiple
        aria-label={label}
        className="min-w-0 flex-1"
        value={value.map((entry) => entry.address)}
        onValueChange={(next) => change(next as string[])}
        onCreate={create}
        // The source has matched already: its order stands.
        rank={(_query, items) => items}
        options={async (query) => {
          if (query.trim().length < 2) return []
          const found = await source.contacts(query.trim())
          for (const contact of found) names.current.set(contact.address, contact.name)
          return found.map((contact) => ({
            value: contact.address,
            label: named(contact.name) ?? contact.address,
            description: named(contact.name) === null ? undefined : contact.address,
          }))
        }}
      />
    </div>
  )
}
