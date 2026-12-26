import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

// Each area of src/ may import only what its runtime has. src/core runs in a browser, a server and a worker,
// so one stray import or global breaks one of them at runtime. This reads source text rather than dist: no
// build, and it names the offending file.

const PACKAGE_DIR = resolve(import.meta.dir, '../..')
const SRC_DIR = join(PACKAGE_DIR, 'src')

const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
}
const DEPENDENCIES = Object.keys(manifest.dependencies ?? {})

/** What core and seed may not name: both run in a browser, a server and a worker. */
const RUNTIME_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'Buffer',
  'Bun',
  'Deno',
  'process.',
]

interface Area {
  name: string
  /** Specifier prefixes this area may not import (`node:` also covers `bun:`'s sibling rule below). */
  banned: string[]
  /** When true only relative imports inside the area and declared dependencies are allowed. */
  closed?: boolean
  /** Other areas a closed area may import from. */
  uses?: string[]
  /** Names the area's code may not use. */
  globals?: string[]
}

const AREAS: Area[] = [
  { name: 'core', banned: ['node:', 'bun:'], closed: true, globals: RUNTIME_GLOBALS },
  {
    name: 'seed',
    banned: ['node:', 'bun:'],
    closed: true,
    uses: ['core'],
    globals: RUNTIME_GLOBALS,
  },
  { name: 'http', banned: ['node:', 'bun:'] },
  { name: 'queries', banned: ['node:', 'bun:'] },
  { name: 'react', banned: ['node:', 'bun:'] },
  { name: 'elysia', banned: ['react', 'node:', 'bun:'] },
]

/** Strings are matched first and kept, so a `/*` inside a glob does not open a comment. */
const STRING_OR_COMMENT_RE =
  /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*/g
const INTERPOLATION_RE = /\$\{([^}]*)\}/g

const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g

function dir(area: Area): string {
  return join(SRC_DIR, area.name)
}

function files(area: Area): string[] {
  return readdirSync(dir(area), { recursive: true, encoding: 'utf8' }).filter((name) =>
    /\.tsx?$/.test(name),
  )
}

function specifiers(source: string): string[] {
  const code = source.replace(STRING_OR_COMMENT_RE, (_match, string?: string) => string ?? ' ')
  return Array.from(code.matchAll(SPECIFIER_RE), (match) => match[2] ?? '')
}

/** Code with comments and the contents of strings blanked, so a mention in either passes. */
function code(source: string): string {
  return source.replace(STRING_OR_COMMENT_RE, (_match, string?: string) => {
    if (string === undefined) return ' '
    if (!string.startsWith('`')) return "''"
    // A template's text is blanked; the code inside its `${...}` is not.
    return Array.from(string.matchAll(INTERPOLATION_RE), (match) => ` ${match[1] ?? ''} ; `).join(
      '',
    )
  })
}

function packageOf(specifier: string): string {
  const segments = specifier.split('/')
  return segments.slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
}

function isBanned(area: Area, specifier: string): boolean {
  return area.banned.some((prefix) =>
    prefix.endsWith(':') || prefix.endsWith('/')
      ? specifier.startsWith(prefix)
      : packageOf(specifier) === prefix,
  )
}

function isAllowed(area: Area, file: string, specifier: string): boolean {
  if (isBanned(area, specifier)) return false
  if (!area.closed) return true
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const target = resolve(dirname(file), specifier)
    return [area.name, ...(area.uses ?? [])].some((name) => {
      const inside = relative(join(SRC_DIR, name), target)
      return inside !== '..' && !inside.startsWith(`..${sep}`)
    })
  }
  return DEPENDENCIES.includes(packageOf(specifier))
}

function violations(area: Area, file: string, source: string): string[] {
  const label = relative(dir(area), file)
  const imports = specifiers(source)
    .filter((specifier) => !isAllowed(area, file, specifier))
    .map((specifier) => `${label} imports '${specifier}'`)
  const stripped = code(source)
  const names = (area.globals ?? [])
    .filter((name) =>
      name.endsWith('.')
        ? new RegExp(`(^|[^\\w$.])${name.slice(0, -1)}\\.`).test(stripped)
        : new RegExp(`(^|[^\\w$.])${name}\\b`).test(stripped),
    )
    .map((name) => `${label} uses '${name}'`)
  return [...imports, ...names]
}

describe('the import boundaries of src/', () => {
  test('every directory of src/ is an area with an entry', () => {
    const dirs = readdirSync(SRC_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
    expect(dirs.toSorted()).toEqual(AREAS.map((area) => area.name).toSorted())
    for (const name of dirs) expect(existsSync(join(SRC_DIR, name, 'index.ts'))).toBe(true)
  })

  for (const area of AREAS) {
    test(`src/${area.name} keeps to its imports`, () => {
      const found = files(area).flatMap((name) => {
        const file = join(dir(area), name)
        return violations(area, file, readFileSync(file, 'utf8'))
      })

      expect(found).toEqual([])
    })
  }
})

describe('the scan flags a breach and passes a mention', () => {
  const core = AREAS[0] as Area
  const byName = (name: string): Area => AREAS.find((area) => area.name === name) as Area

  test('core: node:, bun: and undeclared packages', () => {
    const file = join(dir(core), 'x.ts')
    for (const line of [
      "import 'node:fs'",
      "import { x } from 'node:path'",
      "import { y } from 'bun:test'",
      "import { useState } from 'react'",
      "const m = import('react-dom')",
    ]) {
      expect(violations(core, file, line)).toHaveLength(1)
      expect(violations(core, file, `// ${line}`)).toEqual([])
      expect(violations(core, file, `/*\n * ${line}\n */`)).toEqual([])
    }
    expect(violations(core, file, "import 'node:fs'")).toEqual(["x.ts imports 'node:fs'"])
  })

  test('core: a relative import that leaves src/core', () => {
    const file = join(dir(core), 'sub/x.ts')

    expect(violations(core, file, "import { a } from '../../react/index.ts'")).toHaveLength(1)
    expect(violations(core, file, "import { b } from '../types.ts'")).toEqual([])
  })

  test('seed: its own files and core, nothing else in src/', () => {
    const area = byName('seed')
    const file = join(dir(area), 'x.ts')

    expect(violations(area, file, "import { a } from '../core/index.ts'")).toEqual([])
    expect(violations(area, file, "import { b } from './y.ts'")).toEqual([])
    expect(violations(area, file, "import { c } from '../react/index.ts'")).toHaveLength(1)
    expect(violations(area, file, 'const d = document.body')).toHaveLength(1)
    expect(
      violations(byName('core'), join(dir(byName('core')), 'x.ts'), "import '../seed/index.ts'"),
    ).toHaveLength(1)
  })

  test('core: DOM and runtime names', () => {
    const file = join(dir(core), 'x.ts')
    for (const line of [
      'export const a = window.name',
      'const d = document.body',
      'const n = navigator.userAgent',
      "localStorage.setItem('a', 'b')",
      'sessionStorage.clear()',
      'indexedDB.open',
      'const b = Buffer.from([])',
      'const v = Bun.version',
      'const w = Deno.cwd()',
      'const e = process.env',
      'const t = `${document.title}`',
      'const h = `${process.env.HOME}/x`',
    ]) {
      expect(violations(core, file, line)).toHaveLength(1)
      expect(violations(core, file, `// ${line}`)).toEqual([])
      expect(violations(core, file, `const s = '${line.replaceAll("'", '')}'`)).toEqual([])
    }
    expect(violations(core, file, 'export const a = window.name')).toEqual(["x.ts uses 'window'"])
    expect(violations(core, file, 'const processed = 1; const q = o.process.x')).toEqual([])
    expect(violations(core, file, 'const t = `the window and the document`')).toEqual([])
  })

  test('http and react import no node: or bun:', () => {
    for (const name of ['http', 'react']) {
      const area = byName(name)
      const file = join(dir(area), 'x.ts')
      expect(violations(area, file, "import 'node:fs'")).toHaveLength(1)
      expect(violations(area, file, "import 'bun:sqlite'")).toHaveLength(1)
      expect(violations(area, file, "// import 'node:fs'")).toEqual([])
    }
  })

  test('elysia imports no react, node: or bun:', () => {
    const area = byName('elysia')
    const file = join(dir(area), 'x.ts')
    for (const line of ["import 'react'", "import 'node:fs'", "import 'bun:sqlite'"]) {
      expect(violations(area, file, line)).toHaveLength(1)
      expect(violations(area, file, `/* ${line} */`)).toEqual([])
    }
    expect(violations(area, file, "import { Elysia } from 'elysia'")).toEqual([])
  })
})
