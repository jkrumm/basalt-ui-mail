import { test } from 'bun:test'
import { createMemorySource, mailSourceConformance } from '../../src/core/index.ts'

const cases = mailSourceConformance((data) => {
  let offset = 0
  return {
    source: createMemorySource({ data, now: () => Date.now() + offset }),
    advance: (ms) => {
      offset += ms
    },
  }
})

for (const c of cases) test(c.name, c.run)
