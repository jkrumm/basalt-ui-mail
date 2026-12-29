// The Elysia plugin: a MailSource under one prefix. It checks no credentials: the host's guard runs first. A
// write needs a content type a cross-site form cannot send, so a browser asks first (CORS preflight).

import { Elysia, ValidationError, t } from 'elysia'
import type { Static, TSchema } from 'typebox'
import { Value } from 'typebox/value'
import { MAX_ATTACHMENT_BYTES, MailError } from '../core/index.js'
import type { Action, Draft, Link, ListOptions, MailErrorCode, MailSource } from '../core/index.js'
import * as s from './schemas.js'
import { eventStream } from './sse.js'

type Verdict = Parameters<MailSource['classify']>[1]
type SenderChange = Parameters<MailSource['senders']['set']>[1]

export interface MailRoutesOptions {
  /** The source of this request; may throw a `Response` (a 401, say), which is answered as it is. */
  sourceFor: (request: Request) => MailSource | Promise<MailSource>
  /** Default `/api/mail`. */
  prefix?: string
  /** How often `/watch` sends a comment line; default 5000. */
  heartbeatMs?: number
  /** Abort it at shutdown: every open `/watch` stream ends, and a later one ends at once. */
  drainSignal?: AbortSignal
}

const STATUS_OF: Record<MailErrorCode, number> = {
  'not-found': 404,
  invalid: 400,
  conflict: 409,
  'session-required': 401,
  unsupported: 501,
  unavailable: 503,
}

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  501: 'Not Implemented',
  503: 'Service Unavailable',
}

const PROBLEM_CONTENT_TYPE = 'application/problem+json'
const JSON_TYPE = 'application/json'
const BYTES_TYPE = 'application/octet-stream'

function problem(status: number, type: string, detail: string): Response {
  return new Response(JSON.stringify({ type, title: TITLES[status], status, detail }), {
    status,
    headers: { 'content-type': PROBLEM_CONTENT_TYPE },
  })
}

const json = (value: unknown): Response => Response.json(value)
const noContent = (): Response => new Response(null, { status: 204 })

/** The body as JSON that matches `schema`. */
async function body<S extends TSchema>(request: Request, schema: S): Promise<Static<S>> {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    throw new MailError('invalid', 'the body is not JSON')
  }
  if (!Value.Check(schema, value)) {
    const [first] = Value.Errors(schema, value)
    throw new MailError('invalid', `the body ${first?.instancePath ?? ''} ${first?.message ?? ''}`)
  }
  return value as Static<S>
}

/** The raw bytes of an upload, read only as far as the limit. */
async function upload(request: Request): Promise<Uint8Array> {
  const tooLarge = () =>
    problem(413, 'too_large', `an attachment holds at most ${MAX_ATTACHMENT_BYTES} bytes`)
  if (Number(request.headers.get('content-length') ?? '0') > MAX_ATTACHMENT_BYTES) throw tooLarge()
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > MAX_ATTACHMENT_BYTES) throw tooLarge()
    chunks.push(chunk)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes
}

function param(url: URL, name: string): string {
  const value = url.searchParams.get(name)
  if (value === null) throw new MailError('invalid', `the query names no ${name}`)
  return value
}

function listOptions(url: URL): ListOptions {
  const options: Record<string, string | number> = Object.fromEntries(url.searchParams)
  const limit = url.searchParams.get('limit')
  if (limit !== null) options['limit'] = Number(limit)
  const { sent, ...rest } = options
  return { ...rest, ...(sent === 'true' && { sent: true }) }
}

interface Call {
  source: MailSource
  request: Request
  url: URL
}

export function mailRoutes(options: MailRoutesOptions) {
  const heartbeatMs = options.heartbeatMs ?? 5000

  /** Runs a handler with the request's source; a write must carry `contentType`. */
  const serve =
    (handle: (call: Call) => Promise<Response>, contentType?: string) =>
    async ({ request }: { request: Request }): Promise<Response> => {
      try {
        const source = await options.sourceFor(request)
        const sent = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
        if (contentType !== undefined && sent !== contentType) {
          return problem(415, 'unsupported_media_type', `send ${contentType}`)
        }
        return await handle({ source, request, url: new URL(request.url) })
      } catch (error) {
        if (error instanceof Response) return error
        if (error instanceof MailError) {
          const type = error.code.replaceAll('-', '_')
          return problem(STATUS_OF[error.code], type, error.message)
        }
        throw error
      }
    }

  const doc = (summary: string, schema?: TSchema, type = JSON_TYPE) => ({
    tags: ['mail'],
    summary,
    ...(schema && {
      requestBody: { required: true, content: { [type]: { schema: schema as object } } },
    }),
  })

  /** A write whose JSON body the handler reads and checks itself. */
  const write = <S extends TSchema, R extends object>(
    summary: string,
    schema: S,
    response: R,
    handle: (source: MailSource, value: Static<S>) => Promise<Response>,
  ) =>
    [
      { parse: 'none' as const, detail: doc(summary, schema), response },
      serve(async ({ source, request }) => handle(source, await body(request, schema)), JSON_TYPE),
    ] as const

  const read = (handle: (call: Call) => Promise<unknown>) =>
    serve(async (call) => json(await handle(call)))

  const refusals = {
    400: s.Problem,
    401: s.Problem,
    404: s.Problem,
    409: s.Problem,
    415: s.Problem,
    501: s.Problem,
    503: s.Problem,
  }
  const answers = <S extends TSchema>(schema: S) => ({ ...refusals, 200: schema })
  const nothing = { ...refusals, 204: t.Void({ description: 'No content' }) }

  return (
    new Elysia({ prefix: options.prefix ?? '/api/mail' })
      // A query Elysia itself refuses answers like every other bad call.
      .onError(({ error }) =>
        error instanceof ValidationError ? problem(400, 'invalid', error.message) : undefined,
      )
      .get(
        '/accounts',
        { detail: doc('The mail accounts'), response: answers(t.Array(s.AccountSchema)) },
        read(({ source }) => source.accounts()),
      )
      .get(
        '/conversations',
        {
          detail: doc('A page of conversations and the counts'),
          query: s.ListQuery,
          response: answers(s.PageSchema),
        },
        read(({ source, url }) => source.list(listOptions(url))),
      )
      .get(
        '/conversation',
        {
          detail: doc('One conversation with its messages'),
          query: s.IdQuery,
          response: answers(s.ConversationSchema),
        },
        read(({ source, url }) => source.conversation(param(url, 'id'))),
      )
      .get(
        '/outbox',
        { detail: doc('The mails on their way'), response: answers(t.Array(s.OutboxSchema)) },
        read(({ source }) => source.outbox()),
      )
      .get(
        '/draft',
        { detail: doc('One draft'), query: s.IdQuery, response: answers(s.SavedDraftSchema) },
        read(({ source, url }) => source.draft.get(param(url, 'id'))),
      )
      .get(
        '/drafts',
        { detail: doc('The unsent drafts'), response: answers(t.Array(s.SavedDraftSchema)) },
        read(({ source }) => source.draft.list()),
      )
      .get(
        '/contacts',
        {
          detail: doc('Addresses to write to'),
          query: s.ContactsQuery,
          response: answers(t.Array(s.AddressSchema)),
        },
        read(({ source, url }) => {
          const limit = url.searchParams.get('limit')
          return source.contacts(
            url.searchParams.get('query') ?? '',
            limit === null ? undefined : Number(limit),
          )
        }),
      )
      .get(
        '/sender',
        { detail: doc('One sender'), query: s.AddressQuery, response: answers(s.SenderSchema) },
        read(({ source, url }) => source.senders.get(param(url, 'address'))),
      )
      .get(
        '/senders',
        {
          detail: doc('The senders; undecided=true for the new ones without a route'),
          query: s.SendersQuery,
          response: answers(t.Array(s.SenderSchema)),
        },
        read(({ source, url }) =>
          source.senders.list({ undecided: url.searchParams.get('undecided') === 'true' }),
        ),
      )
      .get(
        '/lists',
        { detail: doc('The mailing lists'), response: answers(t.Array(s.ListSchema)) },
        read(({ source }) => source.lists.get()),
      )
      .get(
        '/watch',
        {
          detail: {
            ...doc('Server-sent events: ready, then change { ids }'),
            responses: {
              200: {
                description: 'A server-sent event stream',
                content: { 'text/event-stream': { schema: { type: 'string' } } },
              },
            },
          },
        },
        serve(async ({ source, request }) =>
          eventStream({
            signals: options.drainSignal ? [request.signal, options.drainSignal] : [request.signal],
            heartbeatMs,
            // Subscribed before `ready` goes out, so no change after `ready` is missed.
            start: (send) => {
              const stop = source.watch((change) => send('change', change))
              send('ready', {})
              return stop
            },
          }),
        ),
      )
      .post(
        '/act',
        ...write(
          'Act on conversations',
          s.ActBody,
          answers(s.UndoableSchema),
          async (source, { ids, action, key }) =>
            json(await source.act(ids, action as Action, key)),
        ),
      )
      .post(
        '/undo',
        ...write('Reverse a write', s.UndoBody, nothing, async (source, { token }) => {
          await source.undo(token)
          return noContent()
        }),
      )
      .post(
        '/classify',
        ...write(
          'Correct a verdict',
          s.ClassifyBody,
          answers(s.UndoableSchema),
          async (source, { ids, verdict, key }) =>
            json(await source.classify(ids, verdict as Verdict, key)),
        ),
      )
      .post(
        '/send',
        ...write(
          'Queue a draft for sending',
          s.SendBody,
          answers(s.OutboxSchema),
          async (source, { draftId, version, key }) =>
            json(await source.send(draftId, version, key)),
        ),
      )
      .post(
        '/suggest',
        ...write(
          'Text for a reply',
          s.SuggestBody,
          answers(s.SuggestionSchema),
          async (source, { id }) => json(await source.suggest(id)),
        ),
      )
      .post(
        '/link',
        ...write(
          'Link something to a conversation',
          s.LinkBody,
          answers(t.Array(s.LinkSchema)),
          async (source, { id, link }) => json(await source.link(id, link as Link)),
        ),
      )
      .post(
        '/attachment',
        {
          parse: 'none',
          detail: doc('Add a file to a draft', t.String({ format: 'binary' }), BYTES_TYPE),
          query: s.UploadQuery,
          response: { ...answers(s.SavedDraftSchema), 413: s.Problem },
        },
        serve(async ({ source, request, url }) => {
          const file = { name: param(url, 'name'), type: param(url, 'type') }
          const bytes = await upload(request)
          return json(await source.attachment.add(param(url, 'draftId'), { ...file, bytes }))
        }, BYTES_TYPE),
      )
      .put(
        '/draft',
        ...write(
          'Create a draft, or replace it by id',
          s.DraftSchema,
          answers(s.SavedDraftSchema),
          async (source, draft) => json(await source.draft.save(draft as Draft)),
        ),
      )
      .put(
        '/sender',
        ...write(
          'Change where a sender goes and whether images show',
          s.SenderBody,
          answers(s.SenderSchema),
          async (source, { address, ...change }) =>
            json(await source.senders.set(address, change as SenderChange)),
        ),
      )
      .put(
        '/list',
        ...write(
          'Follow or unfollow a list',
          s.FollowBody,
          answers(s.ListSchema),
          async (source, { id, followed }) => json(await source.lists.follow(id, followed)),
        ),
      )
      .delete(
        '/draft',
        ...write('Discard a draft', s.DiscardBody, nothing, async (source, { id }) => {
          await source.draft.discard(id)
          return noContent()
        }),
      )
      .delete(
        '/attachment',
        ...write(
          'Remove a file from a draft',
          s.RemoveAttachmentBody,
          answers(s.SavedDraftSchema),
          async (source, { draftId, attachmentId }) =>
            json(await source.attachment.remove(draftId, attachmentId)),
        ),
      )
      .delete(
        '/link',
        ...write(
          'Unlink by ref',
          s.UnlinkBody,
          answers(t.Array(s.LinkSchema)),
          async (source, { id, ref }) => json(await source.unlink(id, ref)),
        ),
      )
  )
}

export type MailRoutes = ReturnType<typeof mailRoutes>
