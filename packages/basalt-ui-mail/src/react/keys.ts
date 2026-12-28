/**
 * The keys of the mail parts, and the one hook that binds them. A key rests while the owner types, while a dialog or
 * menu is open, on a repeat of a held key and when it was pressed outside the page. The binding is on the document, not
 * the page root: focus falls to the body when the control that held it goes, such as after Done.
 */
import type { RefObject } from 'react'
import { useHotkey } from '@tanstack/react-hotkeys'

export const MAIL_KEYS = {
  next: { key: 'J', cap: 'j', name: 'Next conversation' },
  previous: { key: 'K', cap: 'k', name: 'Previous conversation' },
  open: { key: 'Enter', cap: 'Enter', name: 'Open' },
  done: { key: 'E', cap: 'e', name: 'Done or archive' },
  reply: { key: 'R', cap: 'r', name: 'Reply' },
  replyAll: { key: 'A', cap: 'a', name: 'Reply all' },
  forward: { key: 'F', cap: 'f', name: 'Forward' },
  draft: { key: 'D', cap: 'd', name: 'Draft a reply' },
  task: { key: 'T', cap: 't', name: 'Task' },
  snooze: { key: 'S', cap: 's', name: 'Snooze' },
  move: { key: 'M', cap: 'm', name: 'Move to' },
  undo: { key: 'Z', cap: 'z', name: 'Undo' },
  help: { key: '?', cap: '?', name: 'Keyboard shortcuts' },
} as const

export type MailKey = keyof typeof MAIL_KEYS

/** A control's name with its key, as a tooltip shows it. */
export const keyed = (label: string, ...ids: MailKey[]): string =>
  `${label} (${ids.map((id) => MAIL_KEYS[id].cap).join(', ')})`

const TYPING =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'
const PRESSABLE = 'button, a[href], summary, [role="tab"], [role="menuitem"]'
const LAYER = ['dialog', 'alertdialog', 'menu', 'listbox']
  .map((role) => `[role="${role}"][data-open]`)
  .join(', ')

/** Where a key was pressed. Over an HTML mail the event reaches the frame element, and the focus is inside its document. */
export function keyOrigin(event: KeyboardEvent): Element | null {
  const target = event.target as (Element & { contentDocument?: Document | null }) | null
  return target?.contentDocument?.activeElement ?? target
}

/** `home` is where the key belongs: an open dialog around it does not rest it. `anywhere` takes it from outside too. */
function rests(event: KeyboardEvent, home: Element | null, anywhere: boolean): boolean {
  if (event.repeat || event.isComposing) return true
  const target = event.target as Node
  const origin = keyOrigin(event)
  if (origin?.closest?.(TYPING)) return true
  if (event.key === 'Enter' && origin?.closest?.(PRESSABLE)) return true
  if (
    [...document.querySelectorAll(LAYER)].some((layer) => home === null || !layer.contains(home))
  ) {
    return true
  }
  const nowhere = target === document.body || target === document.documentElement
  return !anywhere && home !== null && !nowhere && target !== document && !home.contains(target)
}

/**
 * Binds one mail key while `run` is given. A `run` that answers false did nothing, and the key keeps its own effect.
 */
export function useMailKey(
  id: MailKey,
  run: ((event: KeyboardEvent) => boolean | void) | undefined,
  home?: RefObject<Element | null>,
  { anywhere = false }: { anywhere?: boolean } = {},
): void {
  const { key, name } = MAIL_KEYS[id]
  useHotkey(
    key,
    (event) => {
      if (run === undefined || rests(event, home?.current ?? null, anywhere)) return
      if (run(event) !== false) event.preventDefault()
    },
    {
      enabled: run !== undefined,
      // `j` and `k` also reach a focused list row, which prevents them; the others yield to whoever took the key.
      ignoreDefaultPrevented: id !== 'next' && id !== 'previous',
      ignoreInputs: true,
      preventDefault: false,
      stopPropagation: false,
      conflictBehavior: 'allow',
      meta: { name, group: 'Mail' },
    },
  )
}
