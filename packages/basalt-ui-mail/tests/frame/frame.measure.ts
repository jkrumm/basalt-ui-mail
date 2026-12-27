// Feeds HtmlFrame hostile, invented, unsanitised mail, as if the source had failed, in two real engines. Prints
// three counts per engine and exits 1 unless all are 0, the frame's height settles and no
// wide mail is cut. Not part of `bun test`: it needs Playwright's browsers
// (`bunx playwright install chromium webkit`).
import { chromium, webkit } from 'playwright'
import type { BrowserType, Request } from 'playwright'

import { FIXTURES } from '../../../../spikes/html/fixtures.ts'
import { newsletter } from '../../src/seed/bodies.ts'

const HOST = 'https://host.test/'

const bundle = await Bun.build({
  entrypoints: [new URL('./host.tsx', import.meta.url).pathname],
  target: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const hostScript = await bundle.outputs[0]!.text()

interface Counts {
  scripts: number
  requests: number
  navigations: number
  problems: string[]
}

async function measure(type: BrowserType): Promise<Counts> {
  const browser = await type.launch()
  const counts: Counts = { scripts: 0, requests: 0, navigations: 0, problems: [] }
  for (const fixture of FIXTURES) {
    const context = await browser.newContext()
    context.setDefaultTimeout(5000)
    const page = await context.newPage()
    let clicking = false
    const outside: string[] = []
    // A tab a click opens is the reader's own act. Before the first click every request counts, and after it
    // every one the app or the mail's frame makes.
    const fromApp = (request: Request): boolean => {
      try {
        return request.frame().page() === page
      } catch {
        return false // a new tab's first navigation has no frame yet
      }
    }
    await context.route('**/*', async (route) => {
      const url = route.request().url()
      if (url === HOST) {
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html><body><div id="mail" style="width:600px"></div><script src="/host.js"></script></body></html>',
        })
      }
      if (url === `${HOST}host.js`) {
        return route.fulfill({ contentType: 'text/javascript', body: hostScript })
      }
      // `blob:` and `data:` stay in the browser: WebKit's media controls fetch their own blobs.
      const local = url.startsWith('blob:') || url.startsWith('data:')
      if (!local && (!clicking || fromApp(route.request()))) outside.push(url)
      return route.fulfill({ contentType: 'text/html', body: 'elsewhere' })
    })
    await page.goto(HOST)
    await page.evaluate((html) => window.show(html), fixture.html)
    const element = await page.waitForSelector('iframe')
    await page.waitForTimeout(500)

    const frame = (await element.contentFrame())!
    const sized = await element.evaluate((node) => (node as HTMLElement).style.height !== '')
    if (!sized) counts.problems.push(`${fixture.name}: the frame was not sized`)
    clicking = true
    for (const control of await frame.$$('a, area, button, input[type=submit], div[onclick]')) {
      await control.click({ timeout: 500, force: true }).catch(() => {})
      await page.waitForTimeout(100)
    }
    await page.waitForTimeout(300)

    // The fixtures' scripts set this on the top window.
    if (await page.evaluate(() => '__pwned' in window)) {
      counts.scripts += 1
    }
    counts.requests += outside.length
    if (outside.length > 0) counts.problems.push(`${fixture.name}: ${outside.join(' ')}`)
    if (page.url() !== HOST) counts.navigations += 1
    await context.close()
  }
  await browser.close()
  return counts
}

/** A block sized in `vh` follows the frame's height, which follows the content: the height has to settle. */
async function settles(type: BrowserType): Promise<boolean> {
  const browser = await type.launch()
  const page = await browser.newPage()
  await page.route('**/*', (route) =>
    route.fulfill(
      route.request().url() === HOST
        ? {
            contentType: 'text/html',
            body: '<!doctype html><div id="mail"></div><script src="/host.js"></script>',
          }
        : { contentType: 'text/javascript', body: hostScript },
    ),
  )
  await page.goto(HOST)
  await page.evaluate(() => window.show('<div style="height:100vh"></div><p>Hi</p>'))
  const element = await page.waitForSelector('iframe')
  const height = (): Promise<number> =>
    element.evaluate((node) => (node as HTMLElement).offsetHeight)
  await page.waitForTimeout(500)
  const first = await height()
  await page.waitForTimeout(500)
  const second = await height()
  await browser.close()
  return first === second && second < 400
}

/** A phone leaves the frame 262 px: every wide mail has to show its whole width in it, at its whole height. */
async function cut(type: BrowserType): Promise<string[]> {
  const browser = await type.launch()
  const problems: string[] = []
  const wide = {
    newsletter: newsletter().html!,
    'fixed block': '<div style="width:900px">Hi</div>',
    'unbroken line': `<pre>${'tide '.repeat(60)}</pre>`,
  }
  for (const [name, html] of Object.entries(wide)) {
    const page = await browser.newPage()
    await page.route('**/*', (route) =>
      route.fulfill(
        route.request().url() === HOST
          ? {
              contentType: 'text/html',
              body: '<!doctype html><div id="mail" style="width:262px"></div><script src="/host.js"></script>',
            }
          : { contentType: 'text/javascript', body: hostScript },
      ),
    )
    await page.goto(HOST)
    await page.evaluate((mail) => window.show(mail), html)
    const element = await page.waitForSelector('iframe')
    await page.waitForTimeout(500)
    const frame = (await element.contentFrame())!
    const { over, hidden } = await frame.evaluate(() => {
      const { body } = document
      return {
        over: body.scrollWidth - body.clientWidth,
        hidden: body.lastElementChild!.getBoundingClientRect().bottom - window.innerHeight,
      }
    })
    if (over > 1) problems.push(`${name}: ${over} px wider than the frame`)
    if (hidden > 1) problems.push(`${name}: ${hidden} px cut off the bottom`)
    await page.close()
  }
  await browser.close()
  return problems
}

let failed = false
for (const [name, type] of [
  ['chromium', chromium],
  ['webkit', webkit],
] as const) {
  const { scripts, requests, navigations, problems } = await measure(type)
  console.log(name)
  console.log(`scripts run: ${scripts}`)
  console.log(`outside requests: ${requests}`)
  console.log(`parent navigations: ${navigations}`)
  if (!(await settles(type))) problems.push('vh: the frame keeps growing')
  problems.push(...(await cut(type)))
  for (const problem of problems) console.error(`  ${problem}`)
  failed ||= scripts + requests + navigations + problems.length > 0
}
process.exit(failed ? 1 : 0)
