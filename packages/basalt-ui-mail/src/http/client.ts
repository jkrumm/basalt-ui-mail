// A MailSource over the routes of the Elysia plugin (src/elysia). A refusal arrives as the MailError the server's
// source threw, with the HTTP status; no answer at all is `unavailable`.

import { MailError } from '../core/index.js'
import type { MailChange, MailErrorCode, MailSource } from '../core/index.js'
import { openEventStream } from './sse-client.js'
import type { FetchLike } from './sse-client.js'

export type { FetchLike } from './sse-client.js'

export interface HttpMailSourceOptions {
  /** Where the routes are mounted, prefix included: `/api/mail`, or `https://host.example/api/mail`. */
  baseUrl: string
  /** Default: the global `fetch`. A host sends its credentials from here. */
  fetch?: FetchLike
  /**
   * The `watch` stream reconnects after this long with nothing from the server, its heartbeat included. Default:
   * 30000; 0 turns it off. A host whose routes have heartbeats off (`heartbeatMs: 0`) or slower than this must change
   * it.
   */
  idleTimeoutMs?: number
}

export const RECONNECT_MIN_MS = 1000
export const RECONNECT_MAX_MS = 30_000
/** Six of the routes' default heartbeats. */
export const IDLE_TIMEOUT_MS = 30_000

const CODE_OF_TYPE: Record<string, MailErrorCode> = {
  not_found: 'not-found',
  invalid: 'invalid',
  conflict: 'conflict',
  session_required: 'session-required',
  unsupported: 'unsupported',
  unavailable: 'unavailable',
}

/** For an answer the routes did not write, such as a host guard's 401. */
const CODE_OF_STATUS: Record<number, MailErrorCode> = {
  400: 'invalid',
  401: 'session-required',
  409: 'conflict',
  413: 'invalid',
  415: 'invalid',
  422: 'invalid',
  501: 'unsupported',
}

async function refusal(response: Response): Promise<MailError> {
  const problem = (await response.json().catch(() => null)) as {
    type?: unknown
    detail?: unknown
  } | null
  const named = typeof problem?.type === 'string' ? CODE_OF_TYPE[problem.type] : undefined
  const detail = typeof problem?.detail === 'string' ? problem.detail : response.statusText
  return new MailError(
    named ?? CODE_OF_STATUS[response.status] ?? 'unavailable',
    detail || `the server answered ${response.status}`,
    response.status,
  )
}

function search(values: object): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) params.set(name, String(value))
  }
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

const unanswered = (error: unknown): MailError =>
  new MailError('unavailable', error instanceof Error ? error.message : 'no answer')

/** Waits, or until the signal aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  const over = AbortSignal.any([signal, AbortSignal.timeout(ms)])
  return new Promise((resolve) => {
    if (over.aborted) return resolve()
    over.addEventListener('abort', () => resolve(), { once: true })
  })
}

export function createHttpMailSource(options: HttpMailSourceOptions): MailSource {
  const base = options.baseUrl.replace(/\/+$/, '')
  const send: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const idleMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS
  const listeners = new Set<{ onChange: (change: MailChange) => void }>()
  /** The one stream all watchers share. */
  let stream: AbortController | undefined

  const report = (ids: string[] | null): void => {
    for (const { onChange } of listeners) {
      try {
        onChange({ ids: ids === null ? null : [...ids] })
      } catch {
        // A listener's failure is not the write's, and does not end the stream.
      }
    }
  }

  const request = async (path: string, init?: RequestInit): Promise<Response> => {
    let response: Response
    try {
      response = await send(`${base}${path}`, init)
    } catch (error) {
      throw unanswered(error)
    }
    if (!response.ok) throw await refusal(response)
    return response
  }

  const answer = async <T>(response: Promise<Response>): Promise<T> => {
    const ok = await response
    try {
      return (await ok.json()) as T
    } catch (error) {
      throw unanswered(error)
    }
  }

  const get = <T>(path: string, query: object = {}): Promise<T> =>
    answer<T>(request(`${path}${search(query)}`))

  const call = (method: string, path: string, value: unknown): Promise<Response> =>
    request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(value),
    })

  /** A write tells this source's watchers before it resolves; the stream tells everyone's, this one again. */
  const wrote = async <T>(result: Promise<T>, ids: (value: T) => string[] | null): Promise<T> => {
    const value = await result
    report(ids(value))
    return value
  }
  const draftIds = ({ conversationId }: { conversationId: string | null }): string[] | null =>
    conversationId === null ? null : [conversationId]

  const connect = async ({ signal }: AbortController): Promise<void> => {
    let wait = RECONNECT_MIN_MS
    let lost = false
    while (!signal.aborted) {
      try {
        await openEventStream(`${base}/watch`, {
          fetch: send,
          signal,
          idleMs,
          onEvent: (event, data) => {
            // Only `ready` proves the server watches: a draining one answers and ends without it.
            if (event === 'ready') {
              // Whatever changed while there was no stream is unknown: one report, read again.
              if (lost) report(null)
              lost = false
              wait = RECONNECT_MIN_MS
            }
            if (event === 'change') report((JSON.parse(data) as MailChange).ids)
          },
        })
      } catch {
        // A refused or broken connection is retried like an ended one.
      }
      lost = true
      await pause(wait, signal)
      wait = Math.min(wait * 2, RECONNECT_MAX_MS)
    }
  }

  return {
    accounts: () => get('/accounts'),
    list: (filter = {}) => get('/conversations', filter),
    conversation: (id) => get('/conversation', { id }),
    contacts: (query, limit) => get('/contacts', { query, limit }),

    act: (ids, action, key) =>
      wrote(answer(call('POST', '/act', { ids, action, key })), () => [...ids]),
    classify: (ids, verdict, key) =>
      wrote(answer(call('POST', '/classify', { ids, verdict, key })), () => [...ids]),
    undo: async (token) => {
      await call('POST', '/undo', { token })
      report(null)
    },

    draft: {
      save: (draft) => wrote(answer(call('PUT', '/draft', draft)), draftIds),
      get: (id) => get('/draft', { id }),
      list: () => get('/drafts'),
      discard: async (id) => {
        await call('DELETE', '/draft', { id })
        report(null)
      },
    },

    attachment: {
      add: (draftId, { name, type, bytes }) =>
        wrote(
          answer(
            request(`/attachment${search({ draftId, name, type })}`, {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              // A copy over a plain ArrayBuffer, which is what a request body is typed to take.
              body: new Uint8Array(bytes),
            }),
          ),
          draftIds,
        ),
      remove: (draftId, attachmentId) =>
        wrote(answer(call('DELETE', '/attachment', { draftId, attachmentId })), draftIds),
    },

    send: (draftId, version, key) =>
      wrote(answer(call('POST', '/send', { draftId, version, key })), () => null),
    outbox: () => get('/outbox'),

    senders: {
      get: (address) => get('/sender', { address }),
      set: (address, change) =>
        wrote(answer(call('PUT', '/sender', { ...change, address })), () => null),
      list: (filter = {}) => get('/senders', filter),
    },
    lists: {
      get: () => get('/lists'),
      follow: (id, followed) => wrote(answer(call('PUT', '/list', { id, followed })), () => null),
    },

    suggest: (id) => answer(call('POST', '/suggest', { id })),
    link: (id, link) => wrote(answer(call('POST', '/link', { id, link })), () => [id]),
    unlink: (id, ref) => wrote(answer(call('DELETE', '/link', { id, ref })), () => [id]),

    watch: (onChange) => {
      const listener = { onChange }
      listeners.add(listener)
      if (stream === undefined) {
        stream = new AbortController()
        void connect(stream)
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return
        stream?.abort()
        stream = undefined
      }
    },
  }
}
