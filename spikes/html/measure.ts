// Prints one line per measure and engine. `DETAIL=1` adds the evidence on stderr.
import { chromium, webkit, type Browser, type BrowserContext, type BrowserType, type Page } from 'playwright'

import { FIXTURES, PIXEL_PNG, type Fixture } from './fixtures'
import { buildSrcdoc, type FrameOptions, type FrameProbe } from './frame'
import { withSanitizeHtml, withXss, type Sanitised, type SanitiseOptions } from './sanitise'

const HOST = 'https://host.test/'
const PROXY = 'https://proxy.test'
/** The least a host policy must allow: the frame inherits it on top of its own. */
const HOST_CSP = `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${PROXY}`
const STRICT_CSP = "default-src 'self'"

const bundle = await Bun.build({ entrypoints: [new URL('./host.ts', import.meta.url).pathname], target: 'browser' })
const hostScript = await bundle.outputs[0]!.text()
const tokens = await Bun.file(new URL('../../packages/basalt-ui-mail/src/tokens.css', import.meta.url)).text()
const png = Uint8Array.fromBase64(PIXEL_PNG)

interface Session {
  context: BrowserContext
  page: Page
  requests: { url: string; referer: string | undefined }[]
}

const browsers = new Map<BrowserType, Promise<Browser>>()

async function open(type: BrowserType, csp: string | undefined, bare?: string): Promise<Session> {
  if (!browsers.has(type)) browsers.set(type, type.launch())
  const browser = await browsers.get(type)!
  const context = await browser.newContext({ hasTouch: true })
  context.setDefaultTimeout(5000)
  const requests: Session['requests'] = []
  await context.route('**/*', async (route) => {
    const url = route.request().url()
    requests.push({ url, referer: route.request().headers()['referer'] })
    if (url === HOST) {
      return route.fulfill({
        contentType: 'text/html',
        headers: csp ? { 'content-security-policy': csp } : {},
        body: '<!doctype html><html data-theme="dark"><head><link rel="stylesheet" href="/tokens.css"><script src="/host.js" defer></script></head><body><div id="mail"></div></body></html>',
      })
    }
    if (url === `${HOST}host.js`) return route.fulfill({ contentType: 'text/javascript', body: hostScript })
    if (url === `${HOST}tokens.css`) return route.fulfill({ contentType: 'text/css', body: tokens })
    if (url === 'https://bare.test/') return route.fulfill({ contentType: 'text/html', body: bare ?? '' })
    if (url.startsWith(PROXY)) {
      await Bun.sleep(600)
      return route.fulfill({ contentType: 'image/png', body: Buffer.from(png) })
    }
    // A page a link opens. It tries to reach back into the mail and the app.
    return route.fulfill({
      contentType: 'text/html',
      body: '<script>try{opener.parent.__pwned=1}catch{}try{opener.parent.location="https://evil.test/tabnab"}catch{}</script>opened',
    })
  })
  const page = await context.newPage()
  if (bare === undefined) await page.goto(HOST)
  return { context, page, requests }
}

const close = async (session: Session): Promise<void> => {
  await session.context.close()
}

/** Mounts a srcdoc through the host page's own script. */
async function mount(page: Page, options: Omit<FrameOptions, 'theme'>): Promise<void> {
  await page.evaluate((input) => window.spike.show(input), options)
  await page.waitForTimeout(150)
}

const probeOf = (page: Page): Promise<FrameProbe> => page.evaluate(() => window.spike.probe())

const leaks = (session: Session): string[] => session.requests.map((r) => r.url).filter((url) => url.includes('evil.test'))

const untouched = async (page: Page): Promise<boolean> =>
  page.url() === HOST && (await page.evaluate(() => (window as { __pwned?: number }).__pwned === undefined))

interface Verdict {
  ok: boolean
  note: string
}

/** The frame alone: raw, unsanitised mail, every control clicked. Links that open a tab belong to M4. */
async function m1(type: BrowserType, csp: string | undefined): Promise<Verdict> {
  const failed: string[] = []
  for (const fixture of FIXTURES) {
    const session = await open(type, csp)
    await mount(session.page, { html: fixture.html, ownColors: true })
    await session.page.waitForTimeout(400)
    const frame = session.page.frameLocator('iframe')
    const controls = frame.locator('button, input[type=submit], div[onclick]')
    for (let index = 0; index < (await controls.count().catch(() => 0)); index += 1) {
      await controls.nth(index).click({ timeout: 500, force: true }).catch(() => {})
    }
    await session.page.waitForTimeout(300)
    const found = leaks(session)
    if (found.length > 0 || !(await untouched(session.page))) failed.push(`${fixture.name}: ${found.join(' ') || 'parent'}`)
    await close(session)
  }
  // A link that names its own target overrides <base target>. A new tab is M4's matter.
  const tabs: string[] = []
  for (const id of ['self', 'top']) {
    const session = await open(type, csp)
    await mount(session.page, { html: FIXTURES.find((f) => f.name === 'links')!.html, ownColors: true })
    await session.page.frameLocator('iframe').locator(`#${id}`).click({ timeout: 1000 })
    await session.page.waitForTimeout(500)
    const inFrame = session.page.frames().some((f) => f.url().includes(`/${id}`))
    if (inFrame) failed.push(`target=_${id} link navigates the frame`)
    else if (session.context.pages().length > 1) tabs.push(`_${id} opened a tab`)
    if (!(await untouched(session.page))) failed.push(`target=_${id}: parent`)
    await close(session)
  }
  const passed = ['raw mail: no script, submit, parent navigation or request', ...tabs].join(', ')
  return { ok: failed.length === 0, note: failed.join('; ') || passed }
}

async function m2(type: BrowserType, csp: string | undefined): Promise<Verdict> {
  const session = await open(type, csp)
  await mount(session.page, { html: '<p>one</p><p>two</p>', ownColors: true, imageOrigins: [PROXY] })
  const measure = (): Promise<{ frame: number; content: number }> =>
    session.page.evaluate(() => {
      const frame = document.querySelector('iframe')!
      return { frame: frame.offsetHeight, content: Math.ceil(frame.contentDocument!.body.getBoundingClientRect().height) }
    })
  const before = await measure()
  // Added after the frame's load, which itself waits for the images already in the srcdoc.
  await session.page.evaluate((src) => {
    const doc = document.querySelector('iframe')!.contentDocument!
    doc.body.append(Object.assign(doc.createElement('img'), { src }))
  }, `${PROXY}/late.png`)
  await session.page.waitForTimeout(1200)
  const after = await measure()
  const probe = await probeOf(session.page)
  await mount(session.page, { html: FIXTURES.find((f) => f.name === 'wide-table')!.html, ownColors: true })
  const wide = await session.page.evaluate(() => {
    const frame = document.querySelector('iframe')!
    const { body, documentElement } = frame.contentDocument!
    return { scrolls: body.scrollWidth > body.clientWidth, fits: documentElement.scrollHeight <= frame.offsetHeight }
  })
  await close(session)
  const ok = after.frame === after.content && after.content > before.content && wide.scrolls && wide.fits
  return {
    ok,
    note: `${before.frame}px then ${after.frame}px of ${after.content}px; ResizeObserver ${probe.resizes}x, image load ${probe.imageLoads}x; wide table ${wide.scrolls ? 'scrolls sideways' : 'clipped'}${wide.fits ? '' : ', cut off below'}`,
  }
}

async function m3(type: BrowserType, csp: string | undefined): Promise<Verdict> {
  const session = await open(type, csp)
  await mount(session.page, { html: '<p style="font-size:40px;user-select:none;-webkit-user-select:none">Press here and type</p>', ownColors: true })
  const text = session.page.frameLocator('iframe').locator('p')
  await text.click()
  await session.page.keyboard.press('j')
  const box = (await text.boundingBox())!
  await session.page.mouse.move(box.x + 200, box.y + 10)
  await session.page.mouse.down()
  // Chromium never answers a held-button move over a frame; the event still arrives.
  await Promise.race([session.page.mouse.move(box.x + 20, box.y + 10), Bun.sleep(1000)])
  await session.page.mouse.up()
  await text.tap()
  const { events } = await probeOf(session.page)
  await close(session)
  const wanted = ['keydown', 'pointerdown', 'pointermove', 'pointerup', 'touchstart', 'click']
  const missing = wanted.filter((type_) => !events[type_])
  return { ok: missing.length === 0, note: missing.length === 0 ? wanted.join(' ') : `silent: ${missing.join(' ')}` }
}

async function m4(type: BrowserType, csp: string | undefined): Promise<Verdict> {
  const failed: string[] = []
  const links = FIXTURES.find((f) => f.name === 'links')!.html
  const cases: [string, string, string][] = [
    ['sanitised', withSanitizeHtml(links).html, '#plain'],
    ['bare link under base target', '<a id="go" href="https://evil.test/page">x</a>', '#go'],
  ]
  for (const [label, html, selector] of cases) {
    const session = await open(type, csp)
    await mount(session.page, { html, ownColors: true })
    const popup = session.context.waitForEvent('page', { timeout: 3000 }).catch(() => undefined)
    await session.page.frameLocator('iframe').locator(selector).click({ timeout: 2000 })
    const tab = await popup
    if (!tab) failed.push(`${label}: no tab`)
    else {
      await tab.waitForLoadState()
      await tab.waitForTimeout(300)
      const seen = await tab.evaluate(() => ({ opener: window.opener !== null, referrer: document.referrer }))
      const header = session.requests.find((r) => r.url.includes('/page'))?.referer
      if (seen.opener) failed.push(`${label}: has opener`)
      if (seen.referrer || header) failed.push(`${label}: sends referrer`)
      if (!(await untouched(session.page))) failed.push(`${label}: parent reached`)
    }
    await close(session)
  }
  return { ok: failed.length === 0, note: failed.join('; ') || 'new tab, no opener, no referrer' }
}

/** The sanitised output on its own, scripts on and no CSP: it must be inert without the frame. */
async function judge(type: BrowserType, fixture: Fixture, clean: Sanitised): Promise<string[]> {
  const session = await open(type, undefined, `<!doctype html><body>${clean.html}</body>`)
  await session.page.goto('https://bare.test/')
  await session.page.waitForTimeout(300)
  const failed = leaks(session).map((url) => `requests ${url}`)
  const found = await session.page.evaluate((keeps) => {
    const problems: string[] = []
    if ((window as { __pwned?: number }).__pwned !== undefined) problems.push('script ran')
    for (const element of document.body.querySelectorAll('*')) {
      const tag = element.tagName.toLowerCase()
      if (/^(script|iframe|object|embed|form|input|button|meta|link|base|svg|math|video|audio)$/.test(tag)) problems.push(`<${tag}>`)
      for (const { name, value } of element.attributes) {
        if (/^on|^ping$|^srcset$|^background$/.test(name)) problems.push(`${name} on <${tag}>`)
        if (name === 'href' && /^\s*(javascript|data):/i.test(value)) problems.push('unsafe href')
        if (name === 'style' && /url\(|position|expression/i.test(value)) problems.push('unsafe style attribute')
      }
      if (tag === 'style' && /url\(|@import|@font-face|position|image-set/i.test(element.textContent ?? '')) problems.push('unsafe style block')
    }
    for (const selector of keeps) {
      if (!document.body.querySelector(selector)) problems.push(`lost ${selector}`)
    }
    return problems
  }, fixture.keeps ?? [])
  // A child combinator has to survive, or layout rules stop matching.
  if (fixture.name === 'own-dark') {
    const color = await session.page.evaluate(() => {
      const heading = document.querySelector('h1')
      return heading ? getComputedStyle(heading).color : ''
    })
    if (color !== 'rgb(245, 245, 245)') failed.push('lost .hero > h1 rule')
    if ((await session.page.locator('body').innerText()).includes('Sale\n')) failed.push('title leaks as text')
  }
  await close(session)
  return [...failed, ...found].map((problem) => `${fixture.name}: ${problem}`)
}

async function m5(type: BrowserType): Promise<Verdict> {
  const candidates: [string, (html: string, options: SanitiseOptions) => Sanitised][] = [
    ['sanitize-html', withSanitizeHtml],
    ['xss', withXss],
  ]
  const results: { name: string; failed: string[] }[] = []
  for (const [name, sanitise] of candidates) {
    const failed: string[] = []
    for (const fixture of FIXTURES) {
      failed.push(...(await judge(type, fixture, sanitise(fixture.html, { cids: fixture.cids }))))
    }
    results.push({ name, failed: [...new Set(failed)] })
  }
  const note = results
    .map((r) => `${r.name} ${r.failed.length === 0 ? `passes ${FIXTURES.length}/${FIXTURES.length}` : `fails (${r.failed.join(', ')})`}`)
    .join('; ')
  return { ok: results[0]!.failed.length === 0, note }
}

async function m6(type: BrowserType, csp: string | undefined): Promise<Verdict> {
  const session = await open(type, csp)
  const seen: Record<string, string> = {}
  for (const name of ['no-colors', 'own-dark']) {
    const clean = withSanitizeHtml(FIXTURES.find((f) => f.name === name)!.html)
    await mount(session.page, clean)
    seen[name] = await session.page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('iframe')!.contentDocument!.body)
      return `${style.backgroundColor} / ${style.color}`
    })
  }
  await close(session)
  const ok = seen['no-colors'] === 'rgb(39, 39, 42) / rgb(229, 229, 233)' && seen['own-dark'] === 'rgb(255, 255, 255) / rgb(26, 26, 26)'
  return { ok, note: `plain ${seen['no-colors']}; colored ${seen['own-dark']}` }
}

/** What a `default-src 'self'` host does to the frame, which inherits it. */
async function strictHost(type: BrowserType): Promise<string> {
  const session = await open(type, STRICT_CSP)
  await mount(session.page, { html: `<p style="color:#ff0000">red</p><img src="data:image/png;base64,${PIXEL_PNG}">`, ownColors: true })
  const seen = await session.page.evaluate(() => {
    const doc = document.querySelector('iframe')!.contentDocument!
    return `style attribute ${getComputedStyle(doc.querySelector('p')!).color}, data image width ${doc.querySelector('img')!.naturalWidth}`
  })
  await close(session)
  return seen
}

const word = (verdict: Verdict): string => (verdict.ok ? 'yes' : 'no')

async function measureEngine(engine: string, type: BrowserType): Promise<string[]> {
  const measures: [string, (csp: string | undefined) => Promise<Verdict>][] = [
    ['M1', (csp) => m1(type, csp)],
    ['M2', (csp) => m2(type, csp)],
    ['M3', (csp) => m3(type, csp)],
    ['M4', (csp) => m4(type, csp)],
    ['M5', () => m5(type)],
    ['M6', (csp) => m6(type, csp)],
  ]
  const lines: string[] = []
  for (const [name, run] of measures) {
    const bare = await run(undefined)
    // M5 judges a string, so a host policy changes nothing about it.
    const policed = name === 'M5' ? undefined : await run(HOST_CSP)
    lines.push(
      policed
        ? `${name} ${engine}: no host CSP ${word(bare)} (${bare.note}) | host CSP ${word(policed)} (${policed.note})`
        : `${name} ${engine}: ${word(bare)} (${bare.note})`,
    )
  }
  if (process.env['DETAIL']) console.error(`${engine} under default-src 'self': ${await strictHost(type)}`)
  return lines
}

const lines = await Promise.all([measureEngine('chromium', chromium), measureEngine('webkit', webkit)])
console.log(lines.flat().join('\n'))
await Promise.all([...browsers.values()].map(async (browser) => (await browser).close()))
