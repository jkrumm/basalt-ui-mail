import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { type BrowserType, chromium, webkit } from 'playwright'

import { office, webmail } from './fixtures'

const root = import.meta.dir
const out = join(root, 'dist')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const CANDIDATES = {
  tiptap: ['@tiptap/core', '@tiptap/pm', '@tiptap/react', '@tiptap/starter-kit'],
  'react-email': ['@react-email/editor', '@tiptap/react'],
  lexical: ['lexical', '@lexical/html', '@lexical/link', '@lexical/list', '@lexical/react', '@lexical/rich-text'],
}
type Name = keyof typeof CANDIDATES
const names = Object.keys(CANDIDATES) as Name[]

// M1: the licence of every installed package the candidate pulls in, react and react-dom aside.
function find(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const path = join(dir, 'node_modules', name)
    if (existsSync(join(path, 'package.json'))) return path
    if (dir === dirname(dir)) return undefined
  }
}
function licences(roots: string[]) {
  const seen = new Map<string, string>()
  const walk = (name: string, from: string, optional: boolean) => {
    if (name === 'react' || name === 'react-dom' || name.startsWith('@types/')) return
    const path = find(name, from)
    if (!path) {
      if (!optional) throw new Error(`${name} is not installed`)
      return
    }
    const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
    const id = `${pkg.name}@${pkg.version}`
    if (seen.has(id)) return
    seen.set(id, typeof pkg.license === 'string' ? pkg.license : 'unknown')
    for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, path, false)
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) walk(dep, path, true)
    for (const dep of Object.keys(pkg.peerDependencies ?? {})) {
      walk(dep, path, pkg.peerDependenciesMeta?.[dep]?.optional === true)
    }
  }
  for (const name of roots) walk(name, root, false)
  const other = [...seen].filter(([, licence]) => !/^\(?(MIT|Apache-2\.0)\b/.test(licence))
  return { total: seen.size, other }
}

async function build(entry: string, outdir: string, external: string[]) {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir,
    target: 'browser',
    format: 'esm',
    splitting: true,
    minify: true,
    external,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!result.success) throw new AggregateError(result.logs, `build of ${entry} failed`)
  return result.outputs
}

// M2: minified gzip bytes of everything the composer's chunk brings, react and react-dom external.
async function weigh(name: Name) {
  const outputs = await build(join(root, `${name}.tsx`), join(out, `${name}-lib`), [
    'react',
    'react/*',
    'react-dom',
    'react-dom/*',
  ])
  let bytes = 0
  for (const output of outputs) {
    if (output.path.endsWith('.js')) bytes += Bun.gzipSync(new Uint8Array(await output.arrayBuffer())).length
  }
  return bytes
}

async function harness(name: Name) {
  const entry = join(out, `${name}-main.ts`)
  await Bun.write(
    entry,
    `import { mount } from '../${name}'
import { serialise } from '../serialise'
import { toText } from '../text'
Object.assign(window, { serialise, toText })
mount(document.getElementById('root'), (api) => Object.assign(window, { api }))`,
  )
  await build(entry, join(out, name), [])
}

const ALLOWED = 'p br strong em u s a ul ol li blockquote pre code h1 h2 h3'.split(' ')

async function drive(engine: BrowserType, name: Name, port: number) {
  const browser = await engine.launch()
  const errors: string[] = []
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('dialog', (dialog) => void dialog.accept('https://example.com/plan'))
    await page.goto(`http://localhost:${port}/${name}`)
    await page.waitForFunction(() => 'api' in window, undefined, { timeout: 10_000 })
    const editable = page.locator('[contenteditable="true"]')
    const tap = (command: string) => page.locator(`[data-cmd="${command}"]`).tap()
    const read = () => page.evaluate(() => (window as any).api.getHTML() as Promise<string>)
    const enter = () => page.keyboard.press('Enter')
    const type = (text: string) => page.keyboard.type(text, { delay: 5 })

    await editable.tap()
    await type('Hello ')
    await tap('bold')
    await type('strong')
    await tap('bold')
    await type(' and ')
    await tap('italic')
    await type('soft')
    await tap('italic')
    await enter()
    await tap('bullet')
    await type('one')
    await enter()
    await type('two')
    await enter()
    await enter()
    await tap('ordered')
    await type('first')
    await enter()
    await enter()
    await tap('quote')
    await type('quoted words')
    await enter()
    await enter()
    await type('read the plan')
    for (let index = 0; index < 4; index++) await page.keyboard.press('Shift+ArrowLeft')
    await tap('link')
    await page.waitForTimeout(100)
    const typed = await read()
    await Bun.write(join(out, `${name}-${engine.name()}-typed.html`), typed)

    // A real paste of exact markup: the next copy puts the fixture on the clipboard, then the key pastes it.
    const paste = async (html: string) => {
      await editable.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      await page.evaluate((markup) => {
        document.addEventListener(
          'copy',
          (event) => {
            // Drop the editor's private clipboard type, or it wins over the HTML on paste.
            event.clipboardData?.clearData()
            event.clipboardData?.setData('text/html', markup)
            event.clipboardData?.setData('text/plain', 'plain fallback')
            event.preventDefault()
          },
          { once: true },
        )
      }, html)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('x')
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('ControlOrMeta+c')
      await page.keyboard.press('ControlOrMeta+v')
      await page.waitForTimeout(200)
      return read()
    }
    const pasted: Record<string, string> = {}
    for (const [label, html] of Object.entries({ office, webmail })) {
      pasted[label] = await paste(html)
      await Bun.write(join(out, `${name}-${engine.name()}-${label}.html`), pasted[label])
    }

    const all = [typed, pasted['office']!, pasted['webmail']!]
    const inspect = (html: string) =>
      page.evaluate(
        ({ html, allowed }) => {
          const bad = new Set<string>()
          for (const element of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('*')) {
            const tag = element.tagName.toLowerCase()
            if (!allowed.includes(tag)) bad.add(tag)
            for (const { name } of element.attributes) {
              if (name !== 'style' && !(tag === 'a' && name === 'href')) bad.add(`${tag}[${name}]`)
            }
          }
          // The parser adds these three to any fragment.
          for (const tag of ['html', 'head', 'body']) if (!html.includes(`<${tag}`)) bad.delete(tag)
          return [...bad]
        },
        { html, allowed: ALLOWED },
      )
    const bad = new Set<string>()
    const badAfter = new Set<string>()
    const clean: string[] = []
    for (const html of all) {
      for (const item of await inspect(html)) bad.add(item)
      const fixed = await page.evaluate((h) => (window as any).serialise(h) as string, html)
      for (const item of await inspect(fixed)) badAfter.add(item)
      clean.push(fixed)
    }
    await Bun.write(join(out, `${name}-${engine.name()}-serialised.html`), clean.join('\n\n'))
    const text = await page.evaluate((h) => (window as any).toText(h) as string, clean[0]!)
    await Bun.write(join(out, `${name}-${engine.name()}-typed.txt`), text)

    const checks: Record<string, boolean> = {
      typing: ['Hello', 'strong', 'soft', 'quoted words'].every((word) => clean[0]!.includes(word)),
      bold: /<strong>strong<\/strong>/.test(clean[0]!),
      italic: /<em>soft<\/em>/.test(clean[0]!),
      bullet: /<ul>.*one.*two.*<\/ul>/s.test(clean[0]!),
      ordered: /<ol>.*first.*<\/ol>/s.test(clean[0]!),
      quote: /<blockquote>.*quoted words.*<\/blockquote>/s.test(clean[0]!),
      link: /<a href="https:\/\/example\.com\/plan">plan<\/a>/.test(clean[0]!),
      officePaste: clean[1]!.includes('bold words') && clean[1]!.includes('href="https://example.com/office"'),
      webmailPaste: clean[2]!.includes('Webmail second item') && clean[2]!.includes('href="https://example.com/webmail"'),
      noOverflow: await page.evaluate(() => document.documentElement.scrollWidth <= 390),
      noErrors: errors.length === 0,
    }
    const failed = Object.keys(checks).filter((key) => !checks[key])
    return { failed, bad: [...bad], badAfter: [...badAfter], errors }
  } finally {
    await browser.close()
  }
}

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const [, name, file] = new URL(request.url).pathname.split('/')
    if (file) return new Response(Bun.file(join(out, name!, file)))
    const entry = readdirSync(join(out, name!)).find((f) => f === `${name}-main.js`)
    return new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="margin:0"><div id="root"></div><script type="module" src="/${name}/${entry}"></script>`,
      { headers: { 'content-type': 'text/html' } },
    )
  },
})

const serialiserLines = readFileSync(join(root, 'serialise.ts'), 'utf8').trim().split('\n').length
console.log(`serialise.ts: ${serialiserLines} lines`)
for (const name of names) {
  const { total, other } = licences(CANDIDATES[name])
  console.log(`${name} licences: ${total} packages, not MIT or Apache-2.0: ${other.map((o) => o.join(' ')).join(', ') || 'none'}`)
  const bytes = await weigh(name)
  console.log(`${name} bytes: ${bytes} gzip (${(bytes / 1000).toFixed(1)} kB)`)
  await harness(name)
  for (const engine of [chromium, webkit]) {
    const result = await drive(engine, name, server.port!)
    console.log(
      `${name} ${engine.name()}: failed checks: ${result.failed.join(' ') || 'none'} | raw outside subset: ${result.bad.join(' ') || 'none'} | serialised outside subset: ${result.badAfter.join(' ') || 'none'}${result.errors.length ? ` | errors: ${result.errors.join('; ')}` : ''}`,
    )
  }
}
await server.stop(true)
