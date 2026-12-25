// A server-sent event reader over fetch. EventSource cannot go through a host's own fetch (a bearer header, say),
// so this reads the response body and splits it into frames. It reads one connection; reconnecting is the caller's.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface OpenEventStreamOptions {
  fetch: FetchLike
  /** Aborting ends the stream and resolves the promise. */
  signal: AbortSignal
  /** The connection ends after this long without an answer or a chunk, comments included; 0 turns it off. */
  idleMs: number
  /** Called per frame with its `event:` name and its `data:` lines joined. */
  onEvent: (event: string, data: string) => void
}

/** Reads `field: value` lines into frames; a line starting `:` is a comment and is dropped. */
function frameParser(emit: OpenEventStreamOptions['onEvent']): (text: string) => void {
  let rest = ''
  let name = 'message'
  let data: string[] = []

  const read = (line: string): void => {
    if (line === '') {
      if (data.length > 0) emit(name, data.join('\n'))
      name = 'message'
      data = []
      return
    }
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') name = value
    else if (field === 'data') data.push(value)
  }

  return (text) => {
    // A CR at the end of a chunk waits: it may be half of a CR LF.
    const lines = (rest + text).split(/\r\n|\n|\r(?!$)/)
    rest = lines.pop() ?? ''
    for (const line of lines) read(line)
  }
}

/** The answer, or a rejection once `signal` aborts: a host's fetch may not pass the signal on. */
function answered(send: FetchLike, url: string, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = send(url, { headers: { accept: 'text/event-stream' }, signal })
    request.then(resolve, reject)
    const leave = (): void => {
      reject(new Error('no answer'))
      // A body that still arrives has no reader.
      void request.then((late) => late.body?.cancel()).catch(() => undefined)
    }
    signal.addEventListener('abort', leave, { once: true })
  })
}

/**
 * Resolves when the stream ends, falls silent or `signal` aborts; rejects on a network error, a non-2xx answer or
 * no answer within `idleMs`.
 */
export async function openEventStream(url: string, options: OpenEventStreamOptions): Promise<void> {
  const { signal, idleMs } = options
  if (signal.aborted) return
  /** This connection alone: the caller's abort ends it, and so does silence. */
  const connection = new AbortController()
  const end = (): void => connection.abort()
  signal.addEventListener('abort', end, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const heard = (): void => {
    clearTimeout(timer)
    if (idleMs > 0) timer = setTimeout(end, idleMs)
  }
  try {
    heard()
    const response = await answered(options.fetch, url, connection.signal)
    heard()
    if (!response.ok || response.body === null)
      throw new Error(`no event stream: ${response.status}`)
    const decoder = new TextDecoder()
    const feed = frameParser(options.onEvent)
    // oxlint-disable-next-line basalt/data-primitive -- this is the fetch reader itself, UI-free and without basalt-ui; no basalt-ui gap
    const reader = response.body.getReader()
    // A host's fetch may not pass the signal on, so abort ends the read here too.
    const cancel = (): void => void reader.cancel().catch(() => undefined)
    connection.signal.addEventListener('abort', cancel, { once: true })
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        heard()
        feed(decoder.decode(value, { stream: true }))
      }
    } finally {
      connection.signal.removeEventListener('abort', cancel)
      cancel()
    }
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', end)
  }
}
