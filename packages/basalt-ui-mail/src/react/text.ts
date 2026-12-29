import type { Address } from '../core/types.js'

/** The trimmed text, or null where it is absent or blank. Mail names and labels are untrusted: callers draw the result as text. */
export function named(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** Who a mail goes to, short: the first recipient and how many more. Undefined where there is none. */
export function recipientLine(list: readonly Address[]): string | undefined {
  const first = list[0]
  if (first === undefined) return undefined
  const name = named(first.name) ?? first.address
  return list.length === 1 ? name : `${name} +${list.length - 1}`
}

/** One line naming who a mail goes to, a part per non-empty field: `To Anna, Ben · Cc Carla`. Undefined where all are empty. */
export function addressLine(
  fields: readonly [word: string, list: Address[]][],
): string | undefined {
  const parts = fields
    .filter(([, list]) => list.length > 0)
    .map(([word, list]) => `${word} ${list.map((e) => named(e.name) ?? e.address).join(', ')}`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}
