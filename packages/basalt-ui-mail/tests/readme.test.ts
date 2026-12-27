import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const PACKAGE_DIR = resolve(import.meta.dir, '..')
const README = readFileSync(resolve(PACKAGE_DIR, '../..', 'README.md'), 'utf8')

const FENCES = [...README.matchAll(/^```(tsx?)\n([\s\S]*?)^```$/gm)].map(([, lang, code]) => ({
  lang: lang!,
  code: code!,
}))

// The README is what npm shows; its examples are compiled against the sources, so a renamed export fails here.
test('the ts and tsx examples of the README type-check', () => {
  expect(FENCES.length).toBeGreaterThanOrEqual(4)
  // Inside the package, so the peers resolve as they do for its own code.
  const dir = mkdtempSync(join(PACKAGE_DIR, '.readme-'))
  try {
    for (const [at, { lang, code }] of FENCES.entries()) {
      // `export {}` makes each file a module of its own.
      writeFileSync(join(dir, `fence-${at}.${lang}`), `${code}\nexport {}\n`)
    }
    // A side-effect import of a stylesheet, which Vite's client types cover in an app.
    writeFileSync(join(dir, 'css.d.ts'), "declare module '*.css'\n")
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        extends: '../tsconfig.json',
        compilerOptions: {
          noEmit: true,
          emitDeclarationOnly: false,
          declaration: false,
          declarationMap: false,
          rootDir: '../../..',
          types: ['bun'],
          // The repo's own strictness, which a host does not have.
          noPropertyAccessFromIndexSignature: false,
          paths: {
            'basalt-ui-mail/*': ['../src/*/index.ts'],
          },
        },
        include: ['fence-*', 'css.d.ts'],
      }),
    )
    const run = Bun.spawnSync([process.execPath, 'check', '--no-script', '-p', dir], {
      cwd: PACKAGE_DIR,
    })
    // The output is the failure message.
    expect(run.exitCode, `${run.stdout}${run.stderr}`).toBe(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the README stays short', () => {
  expect(README.trimEnd().split('\n').length).toBeLessThanOrEqual(150)
})
