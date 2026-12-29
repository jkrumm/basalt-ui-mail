// The invented cast. Every address is under example.com, example.org or example.net.

import type { Address, Lane, MailAccount, Sender } from '../core/index.js'

export const ACCOUNTS: readonly Omit<MailAccount, 'syncedAt'>[] = [
  { id: 'work', address: 'robin@example.com', health: 'ok' },
  { id: 'home', address: 'robin@example.net', health: 'ok', writeFrom: true },
  { id: 'club', address: 'robin@example.org', health: 'stale' },
]

/** The owner as an account's mail names them. */
export function owner(accountId: string): Address {
  const account = ACCOUNTS.find((item) => item.id === accountId) ?? ACCOUNTS[0]
  return { name: 'Robin Vale', address: account?.address ?? 'robin@example.com' }
}

export interface Person {
  name: string | null
  address: string
  /** Null while the owner has not decided, which only a first-time sender is. */
  route: Sender['route']
  images: boolean
}

function person(
  name: string | null,
  address: string,
  route: Sender['route'],
  images = false,
): Person {
  return { name, address, route, images }
}

export const COLLEAGUES: readonly Person[] = [
  person('Kim Harbour', 'kim@example.org', 'todo', true),
  person('Noor Quill', 'noor@example.net', 'todo'),
  person('Ansel Brook', 'ansel.brook@example.com', 'todo'),
  person('Mira Thistle', 'mira@example.org', 'todo', true),
  person('Jonah Pike', 'jonah.pike@example.net', 'todo'),
  person('Tamsin Reed', 'tamsin@example.com', 'todo'),
  person(null, 'front.desk@example.org', 'todo'),
]

/** First-time senders: the generator writes their mail only within the last days. */
export const NEWCOMERS = {
  enquiry: person('Wren Calloway', 'wren@studio.example.com', null),
  invite: person('Ilan Fenwick', 'ilan.fenwick@example.net', null),
}

export interface ListSource {
  id: string
  name: string
  followed: boolean
  sender: Person
}

export const LISTS: readonly ListSource[] = [
  {
    id: 'tidings.example.org',
    name: 'Lighthouse Tidings',
    followed: true,
    sender: person('Lighthouse Tidings', 'news@tidings.example.org', 'reading', true),
  },
  {
    id: 'soil.example.com',
    name: 'The Soil Letter',
    followed: true,
    sender: person('The Soil Letter', 'letter@soil.example.com', 'reading'),
  },
  {
    id: 'deals.example.net',
    name: 'Paper Lantern Deals',
    followed: false,
    sender: person('Paper Lantern Deals', 'offers@deals.example.net', 'hidden'),
  },
]

export const BILLERS: readonly Person[] = [
  person('Cobalt Power', 'billing@cobalt.example.com', 'records'),
  person('Juniper Rail', 'tickets@rail.example.org', 'records'),
  person('Harbour Books Shop', 'orders@books.example.net', 'records', true),
]

export const NUISANCES: readonly Person[] = [
  person('Prize Desk', 'winner@prizes.example.net', 'hidden'),
  person(null, 'no-reply@updates.example.com', 'hidden'),
]

/** What generated mail is about, per lane. */
export const SUBJECTS: Record<Lane, readonly string[]> = {
  people: [
    'Dates for the spring workshop',
    'Draft of the garden plan',
    'Keys for the studio',
    'Question about the second quote',
    'Lunch on Thursday?',
    'Minutes from the committee',
    'The ladder you lent us',
    'Photos from the open day',
  ],
  reading: [
    'This week: tides, moss and a slow recipe',
    'Seven notes on repairing things',
    'What to sow before the frost ends',
    'A short history of the folding chair',
  ],
  records: [
    'Your invoice is ready',
    'Booking confirmation',
    'Receipt for your order',
    'Your monthly statement',
  ],
  noise: [
    'Last chance: everything must go',
    'You have been selected',
    'We updated our terms',
    '48 hours of lantern savings',
  ],
}

export const SENTENCES: readonly string[] = [
  'I had another look this morning and the numbers hold up.',
  'Could you tell me which of the two days suits you better?',
  'The room is free from half past nine.',
  'Nothing is urgent, so take your time.',
  'I have put the longer version in the shared folder.',
  'We can move it to next week if that is easier.',
  'The delivery arrived with one box short.',
  'Thank you for sorting the chairs out.',
]
