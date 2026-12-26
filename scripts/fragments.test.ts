import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseFragment } from 'basalt-config/release-notes'

const UNRELEASED = '.changes/unreleased'
const dir = resolve(import.meta.dir, '..', UNRELEASED)

// The release reads the fragments from a commit; this reads the tree, so a bad one fails before it is committed.
test('every unreleased changie fragment parses', () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.yaml'))) {
    parseFragment(`${UNRELEASED}/${file}`, readFileSync(join(dir, file), 'utf8'))
  }
})

test('a fragment with an unquoted ": " fails naming its file', () => {
  expect(() => parseFragment('broken.yaml', 'body: A search syntax: from and to\n')).toThrow(
    'broken.yaml is not valid YAML',
  )
})
