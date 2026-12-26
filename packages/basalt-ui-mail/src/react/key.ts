/** The key of one write intent, for `MailSource`: a repeat of that intent passes the same one. */
export const newKey = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
