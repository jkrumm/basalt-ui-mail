import type { ConversationRow, Message } from './types.js'

/** Whether a conversation holds `query`, case-blind, in its subject, snippet, sender or a message's text. */
export function matchesQuery(
  row: ConversationRow,
  messages: readonly Message[],
  query: string,
): boolean {
  const wanted = query.trim().toLowerCase()
  const holds = (text: string | null): boolean => text?.toLowerCase().includes(wanted) ?? false
  return (
    wanted === '' ||
    [row.subject, row.snippet, row.from.name, row.from.address].some(holds) ||
    messages.some((message) => holds(message.text))
  )
}
