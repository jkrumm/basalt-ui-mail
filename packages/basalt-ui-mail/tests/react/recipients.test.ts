import { describe, expect, test } from 'bun:test'

import { parseAddress } from '../../src/react/recipients.tsx'

describe('a typed recipient', () => {
  test('an address, bare or named, is read', () => {
    expect(parseAddress(' bob@example.com, ')).toEqual({ name: null, address: 'bob@example.com' })
    expect(parseAddress('"Bob B" <bob@example.com>')).toEqual({
      name: 'Bob B',
      address: 'bob@example.com',
    })
  })

  test('text that is no address is none', () => {
    for (const text of ['John', 'john@', 'a b@example.com', '']) {
      expect(parseAddress(text)).toBeNull()
    }
  })
})
