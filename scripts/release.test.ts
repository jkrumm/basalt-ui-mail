import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { plan } from './release-plan.ts'

const NAME = 'basalt-ui-mail'
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function repo(subject: string): string {
  const root = mkdtempSync(join(tmpdir(), 'release-test-'))
  dirs.push(root)
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const git = (...args: string[]) => {
    const done = Bun.spawnSync(['git', '-C', root, ...args], { env: process.env, stderr: 'pipe' })
    if (done.exitCode !== 0) throw new Error(done.stderr.toString())
  }
  put('packages/basalt-ui-mail/package.json', JSON.stringify({ name: NAME, version: '0.0.0' }))
  git('init', '-q', '-b', 'master')
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 't')
  git('config', 'commit.gpgsign', 'false')
  git('add', '.')
  git('commit', '-qm', subject)
  return root
}

describe('the release plan of the package', () => {
  test('the first release is 0.1.0 and waits for its fragment', () => {
    const result = plan(repo('feat: the first parts'), NAME)

    expect(result).toMatchObject({ due: true, version: '0.1.0', bump: 'first' })
    expect(result.due && result.refusal).toContain('no fragment')
  })

  test('a chore alone releases nothing', () => {
    expect(plan(repo('chore: scaffold'), NAME)).toMatchObject({ due: false })
  })
})
