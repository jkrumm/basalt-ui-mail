import { describe, expect, test } from 'bun:test'

import {
  createMemorySource,
  mailActionsConformance,
  MailError,
  mailSourceConformance,
  MAX_ATTACHMENT_BYTES,
} from '../../src/core/index.ts'
import type { Draft, MailChange, MailData, MemorySourceOptions } from '../../src/core/index.ts'
import { mailRoutes } from '../../src/elysia/index.ts'
import type { MailRoutesOptions } from '../../src/elysia/index.ts'
import { createHttpMailSource } from '../../src/http/index.ts'
import type { FetchLike } from '../../src/http/index.ts'
import { seedMail } from '../../src/seed/index.ts'

const BASE = 'http://mail.test/api/mail'

function serve(options: Partial<MailRoutesOptions> & Partial<MemorySourceOptions> = {}) {
  let skew = 0
  const memory = createMemorySource({
    data: seedMail({ now: new Date() }),
    now: () => Date.now() + skew,
    ...options,
  })
  const app = mailRoutes({ sourceFor: () => memory, ...options })
  const fetch: FetchLike = async (input, init) => app.handle(new Request(input, init))
  return {
    memory,
    fetch,
    source: createHttpMailSource({ baseUrl: BASE, fetch }),
    advance: (ms: number) => {
      skew += ms
    },
  }
}

const make = (data: MailData) => serve({ data })

describe('the reading rules over HTTP', () => {
  for (const c of mailSourceConformance(make)) test(c.name, c.run)
})

describe('the writing rules over HTTP', () => {
  for (const c of mailActionsConformance(make)) test(c.name, c.run)
})

async function failure(action: Promise<unknown>): Promise<MailError> {
  const error = await action.then(
    () => undefined,
    (caught: unknown) => caught,
  )
  expect(error).toBeInstanceOf(MailError)
  return error as MailError
}

const draftOf = (accountId: string): Draft => ({
  accountId,
  conversationId: null,
  mode: 'new',
  to: [],
  cc: [],
  bcc: [],
  subject: 'Files',
  text: '',
  html: null,
  attachments: [],
})

/** The next `count` changes a watcher reports. */
function changes(watch: (onChange: (change: MailChange) => void) => () => void, count = 1) {
  const seen: MailChange[] = []
  return new Promise<MailChange[]>((resolve) => {
    const stop = watch((change) => {
      seen.push(change)
      if (seen.length < count) return
      stop()
      resolve(seen)
    })
  })
}

describe('the wire', () => {
  test('415: a write without its content type, multipart included', async () => {
    const { fetch } = serve()
    const form = new FormData()
    form.set('file', new Blob(['x']), 'x.txt')
    const refused: [string, RequestInit][] = [
      ['/act', { method: 'POST', body: '{}' }],
      ['/undo', { method: 'POST', body: new URLSearchParams({ token: 'x' }) }],
      ['/draft', { method: 'PUT', body: '{}', headers: { 'content-type': 'text/plain' } }],
      ['/link', { method: 'DELETE' }],
      ['/act', { method: 'POST', body: form }],
      ['/attachment?draftId=d&name=x&type=text/plain', { method: 'POST', body: form }],
    ]
    for (const [path, init] of refused) {
      const response = await fetch(`${BASE}${path}`, init)
      expect([path, response.status]).toEqual([path, 415])
      expect(response.headers.get('content-type')).toBe('application/problem+json')
    }
  })

  test('400: a body or a query that does not fit', async () => {
    const { fetch } = serve()
    const json = { 'content-type': 'application/json' }
    const refused: [string, RequestInit][] = [
      ['/act', { method: 'POST', body: 'no json', headers: json }],
      ['/act', { method: 'POST', body: '{"ids":[]}', headers: json }],
      ['/conversation', {}],
      ['/conversations?lane=nowhere', {}],
    ]
    for (const [path, init] of refused) {
      const response = await fetch(`${BASE}${path}`, init)
      expect([path, response.status]).toEqual([path, 400])
      expect(await response.json()).toMatchObject({ type: 'invalid', status: 400 })
    }
  })

  test('401: a Response thrown by sourceFor is answered as it is', async () => {
    const { source, fetch } = serve({
      sourceFor: () => {
        throw new Response('sign in', { status: 401 })
      },
    })
    expect(await (await fetch(`${BASE}/accounts`)).text()).toBe('sign in')
    const error = await failure(source.accounts())
    expect([error.code, error.status]).toEqual(['session-required', 401])
  })

  test('a source error keeps its code and gets a status', async () => {
    const { source } = serve({ session: () => false })
    const missing = await failure(source.conversation('nothing'))
    expect([missing.code, missing.status]).toEqual(['not-found', 404])
    const [account] = await source.accounts()
    const draft = await source.draft.save(draftOf(account?.id ?? ''))
    const locked = await failure(source.send(draft.id, draft.version, 'key'))
    expect([locked.code, locked.status]).toEqual(['session-required', 401])
  })

  test('no answer is unavailable', async () => {
    const source = createHttpMailSource({
      baseUrl: BASE,
      fetch: () => Promise.reject(new TypeError('offline')),
    })
    expect((await failure(source.accounts())).code).toBe('unavailable')
  })

  test('an attachment arrives byte for byte, and 413 above 18 MB', async () => {
    let received: Uint8Array | undefined
    const { memory, fetch, source } = serve()
    const add = memory.attachment.add
    memory.attachment.add = (id, file) => {
      received = file.bytes
      return add(id, file)
    }
    const [account] = await source.accounts()
    const draft = await source.draft.save(draftOf(account?.id ?? ''))
    const bytes = Uint8Array.from({ length: 70_000 }, (_, index) => (index * 7) % 256)
    const added = await source.attachment.add(draft.id, {
      name: 'ä &?.bin',
      type: 'application/octet-stream',
      bytes,
    })
    expect(received).toEqual(bytes)
    expect(added.attachments.map(({ name, size }) => [name, size])).toEqual([['ä &?.bin', 70_000]])

    const big = await fetch(`${BASE}/attachment?draftId=${draft.id}&name=big&type=a/b`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
    })
    expect(big.status).toBe(413)
  })

  test('a change made on the server arrives over server-sent events', async () => {
    const { memory, fetch } = serve()
    const opened = Promise.withResolvers<void>()
    const source = createHttpMailSource({
      baseUrl: BASE,
      fetch: async (input, init) => {
        const response = await fetch(input, init)
        opened.resolve()
        return response
      },
    })
    const { items } = await memory.list({ limit: 1 })
    const id = items[0]?.id ?? ''
    const seen = changes(source.watch)
    await opened.promise
    await memory.act([id], { type: 'star' }, 'elsewhere')
    expect(await seen).toEqual([{ ids: [id] }])
  })

  test('the drain signal ends every open watch stream, and a later one at once', async () => {
    const drain = new AbortController()
    const { fetch } = serve({ drainSignal: drain.signal, heartbeatMs: 0 })
    const open = [await fetch(`${BASE}/watch`), await fetch(`${BASE}/watch`)]
    const bodies = Promise.all(open.map((response) => response.text()))

    drain.abort()

    for (const body of await bodies) expect(body).toContain('event: ready')
    expect(await (await fetch(`${BASE}/watch`)).text()).toBe('')
  })

  test('a lost stream reconnects and reports once', async () => {
    const { fetch } = serve()
    let attempts = 0
    const source = createHttpMailSource({
      baseUrl: BASE,
      fetch: (input, init) => {
        attempts += 1
        return attempts === 1 ? Promise.reject(new TypeError('offline')) : fetch(input, init)
      },
    })
    expect(await changes(source.watch)).toEqual([{ ids: null }])
    expect(attempts).toBe(2)
  })

  test('a stream that ends before ready, as a draining server answers, is not a reconnect', async () => {
    const drain = new AbortController()
    drain.abort()
    const draining = serve({ drainSignal: drain.signal })
    const { fetch } = serve()
    let attempts = 0
    const source = createHttpMailSource({
      baseUrl: BASE,
      fetch: (input, init) => {
        attempts += 1
        return attempts <= 2 ? draining.fetch(input, init) : fetch(input, init)
      },
    })
    expect(await changes(source.watch)).toEqual([{ ids: null }])
    expect(attempts).toBe(3)
  })

  /** An event stream that answers and then says nothing. */
  const silent = (): Response =>
    new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } })

  const reconnects: [string, () => Promise<Response>][] = [
    ['a body that never yields', () => Promise.resolve(silent())],
    ['an answer that never comes', () => new Promise<Response>(() => undefined)],
  ]
  for (const [what, first] of reconnects) {
    test(`${what} is left after the idle limit, and reported once`, async () => {
      const { fetch } = serve()
      let attempts = 0
      const source = createHttpMailSource({
        baseUrl: BASE,
        idleTimeoutMs: 100,
        fetch: (input, init) => {
          attempts += 1
          return attempts === 1 ? first() : fetch(input, init)
        },
      })
      const seen: MailChange[] = []
      const stop = source.watch((change) => seen.push(change))
      // Past the limit, the 1 s backoff and several more limits.
      await Bun.sleep(1600)
      stop()
      expect([attempts, seen]).toEqual([2, [{ ids: null }]])
    })
  }

  const open: [string, number, () => Partial<MailRoutesOptions>, ((r: Response) => Response)?][] = [
    ['heartbeats alone keep the stream open past the limit', 500, () => ({ heartbeatMs: 20 })],
    ['a limit of 0 never reconnects', 0, () => ({ heartbeatMs: 0 }), silent],
  ]
  for (const [name, idleTimeoutMs, routes, replace] of open) {
    test(name, async () => {
      const { fetch } = serve(routes())
      let attempts = 0
      const source = createHttpMailSource({
        baseUrl: BASE,
        idleTimeoutMs,
        fetch: async (input, init) => {
          attempts += 1
          const response = await fetch(input, init)
          return replace?.(response) ?? response
        },
      })
      const stop = source.watch(() => undefined)
      await Bun.sleep(1600)
      stop()
      expect(attempts).toBe(1)
    })
  }

  test('only the last unsubscribe aborts the request', async () => {
    const requested = Promise.withResolvers<AbortSignal>()
    const source = createHttpMailSource({
      baseUrl: BASE,
      fetch: (_input, init) => {
        requested.resolve(init?.signal as AbortSignal)
        return Promise.resolve(silent())
      },
    })
    const first = source.watch(() => undefined)
    const second = source.watch(() => undefined)
    const signal = await requested.promise
    first()
    first()
    expect(signal.aborted).toBe(false)
    second()
    expect(signal.aborted).toBe(true)
  })
})
