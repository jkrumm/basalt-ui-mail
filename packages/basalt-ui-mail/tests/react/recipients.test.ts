import { describe, expect, test } from 'bun:test'

import { parseAddress, splitRecipients } from '../../src/react/recipients.tsx'

describe('a typed recipient', () => {
  test('an address, bare or named, is read', () => {
    expect(parseAddress(' bob@example.com, ')).toEqual({ name: null, address: 'bob@example.com' })
    expect(parseAddress('"Bob B" <bob@example.com>')).toEqual({
      name: 'Bob B',
      address: 'bob@example.com',
    })
  })

  test('a list is cut outside quotes and names', () => {
    expect(splitRecipients('"Doe; J" <j@x.y>, Roe, Jane <r@x.y>\nnonsense; k@x.y;')).toEqual({
      taken: [
        { name: 'Doe; J', address: 'j@x.y' },
        { name: 'Roe, Jane', address: 'r@x.y' },
        { name: null, address: 'k@x.y' },
      ],
      rest: 'nonsense',
    })
    expect(splitRecipients('john@, Bob <b@x.y>').rest).toBe('john@')
  })

  test('text that is no address is none', () => {
    for (const text of ['John', 'john@', 'a b@example.com', '']) {
      expect(parseAddress(text)).toBeNull()
    }
  })
})
