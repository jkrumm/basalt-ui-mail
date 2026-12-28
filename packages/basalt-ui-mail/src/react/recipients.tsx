/**
 * One recipient field (To, Cc, Bcc): chips for the chosen addresses, suggestions from `contacts(query)` after two
 * letters, chosen by arrow key or pointer, and any typed or pasted addresses. A basalt `Combobox`, as `TagInput`
 * offers no suggestions.
 *
 * What stands in the field is either sent to or stops the send: text becomes a chip where it reads as an address and
 * stays as text where it does not, until it is corrected or removed by hand.
 */
import { useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent, ReactElement } from 'react'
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
  text: string
  onText: (text: string) => void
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

type Piece = { text: string; separator: string }

/** A list cut at commas, semicolons and line breaks, none of them inside quotes or `<...>`. */
function piecesOf(list: string): Piece[] {
  const pieces: Piece[] = []
  let text = ''
  let quoted = false
  let angled = false
  for (const char of list) {
    if (char === '"') quoted = !quoted
    else if (!quoted && char === '<') angled = true
    else if (!quoted && char === '>') angled = false
    if (!quoted && !angled && ',;\r\n'.includes(char)) {
      pieces.push({ text, separator: char })
      text = ''
    } else text += char
  }
  pieces.push({ text, separator: '' })
  return pieces
}

/** The entries of a recipient list, each one address or text that is none. */
function entriesOf(list: string): string[] {
  const entries: string[] = []
  // An unquoted name with a comma, `Doe, John <j@x.y>`: the parts before the `<` hold no address of their own.
  let held: string[] = []
  for (const { text, separator } of piecesOf(list)) {
    if (separator === ',' && text.trim() !== '' && !/[@<"]/.test(text)) {
      held.push(text)
      continue
    }
    if (text.includes('<') && held.length > 0) entries.push([...held, text].join(',').trim())
    else entries.push(...[...held, text].map((part) => part.trim()).filter((part) => part !== ''))
    held = []
  }
  return entries
}

/** The addresses in a typed or pasted list, and what of it is none. */
export function splitRecipients(list: string): { taken: Address[]; rest: string } {
  const taken: Address[] = []
  const rest: string[] = []
  for (const entry of entriesOf(list)) {
    const parsed = parseAddress(entry)
    if (parsed === null) rest.push(entry)
    else taken.push(parsed)
  }
  return { taken, rest: rest.join(', ') }
}

/** The chosen recipients with the added ones, each address once. */
export function withRecipients(chosen: readonly Address[], added: readonly Address[]): Address[] {
  const all = [...chosen]
  for (const entry of added) {
    if (!all.some((held) => held.address === entry.address)) all.push(entry)
  }
  return all
}

export function Recipients({
  label,
  source,
  value,
  onChange,
  text,
  onText,
  onInvalid,
}: RecipientsProps): ReactElement {
  /** The names suggestions came with, to keep them on the draft. */
  const names = useRef(new Map<string, string | null>())
  /** Whether an arrow key has highlighted a suggestion: only then does Enter take it over the typed text. */
  const arrowed = useRef(false)
  /** An empty field has nothing to suggest, and a list left open over the next field would only say so. */
  const [open, setOpen] = useState(false)

  /** Takes the addresses in `list` as chips and leaves the rest as text; false where it holds none. */
  const commit = (list: string): boolean => {
    const { taken, rest } = splitRecipients(list)
    if (taken.length === 0) return false
    onText(rest)
    onChange(withRecipients(value, taken))
    return true
  }

  const change = (chosen: readonly string[]): void => {
    const added = chosen.find((entry) => !value.some((held) => held.address === entry))
    if (added === undefined) {
      onChange(value.filter((held) => chosen.includes(held.address)))
      return
    }
    const name = names.current.get(added)
    // The create row: it offers the typed text itself.
    if (name === undefined) {
      if (!commit(text)) onInvalid(text.trim())
      return
    }
    // A picked suggestion stands for the last entry, which searched for it; what was typed before it stays.
    const before = splitRecipients(entriesOf(text).slice(0, -1).join(', '))
    onText(before.rest)
    onChange(withRecipients(value, [...before.taken, { name, address: added }]))
  }

  const typing = (next: string): void => {
    arrowed.current = false
    // A typed comma or semicolon ends an address; text that is none yet stays as it was typed.
    if (/[,;]\s*$/.test(next)) {
      const { taken, rest } = splitRecipients(next)
      if (taken.length > 0) {
        onText(rest === '' ? '' : `${rest}, `)
        onChange(withRecipients(value, taken))
        return
      }
    }
    onText(next)
  }

  // An input drops line breaks, so a pasted list is read from the clipboard.
  const paste = (event: ClipboardEvent<HTMLDivElement>): void => {
    const pasted = event.clipboardData.getData('text/plain')
    if (!/[,;\r\n]/.test(pasted)) return
    event.preventDefault()
    const input = event.target as HTMLInputElement
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const lines = pasted.replace(/[\r\n]+/g, '; ')
    const list = input.value.slice(0, start) + lines + input.value.slice(end)
    if (!commit(list)) onText(list)
  }

  const keyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (text.trim() === '' || event.metaKey || event.ctrlKey) return
    if (event.key === 'Tab') commit(text)
    if (event.key !== 'Enter' || arrowed.current) return
    event.preventDefault()
    event.stopPropagation()
    if (!commit(text)) onInvalid(text.trim())
  }

  return (
    <div
      className="flex min-w-0 items-start gap-2"
      onKeyDownCapture={keyDown}
      onPasteCapture={paste}
      // An address typed in full and left in the field is taken, not dropped.
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) commit(text)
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
        // Only what the owner types or erases: a closing list clears nothing here.
        inputValue={text}
        onInputValueChange={(next, details) => {
          if (details.reason === 'input-change') typing(next)
        }}
        autoHighlight={false}
        onItemHighlighted={(item, details) => {
          arrowed.current = item !== null && details.event?.type === 'keydown'
        }}
        open={open && text.trim() !== ''}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) arrowed.current = false
        }}
        onCreate={(typed) => typed}
        // The source has matched already: its order stands.
        rank={(_query, items) => items}
        options={async (query) => {
          const wanted = entriesOf(query).at(-1) ?? ''
          if (wanted.length < 2) return []
          const found = await source.contacts(wanted)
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
