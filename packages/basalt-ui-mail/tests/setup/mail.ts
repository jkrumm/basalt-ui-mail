import type { MailData } from '../../src/core/index.ts'
import { seedMail } from '../../src/seed/index.ts'

/** The seed without its New mail, which heads the inbox: To do then does, for a test that acts on its first rows. */
export function todoFirst(): MailData {
  const data = seedMail({ now: new Date() })
  return { ...data, conversations: data.conversations.filter(({ row }) => row.state !== 'new') }
}
