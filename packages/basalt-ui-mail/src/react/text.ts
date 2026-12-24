/** The trimmed text, or null where it is absent or blank. Mail names and labels are untrusted: callers draw the result as text. */
export function named(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}
