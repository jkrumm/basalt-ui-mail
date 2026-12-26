// The line a row shows of a mail: what the mail says before its quoted history, never the history under it.

import type { Message } from './types.js'

/** The first `max` characters of a mail's own text, on one line: the text before its first quoted part. */
export function snippetOf(message: Pick<Message, 'text' | 'quoted'>, max: number): string {
  const first = message.quoted[0]
  const own = first === undefined ? message.text : message.text.slice(0, first[0])
  return own.replace(/\s+/g, ' ').trim().slice(0, max)
}
