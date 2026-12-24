// A server-sent event reader over fetch. EventSource cannot go through a host's own fetch (a bearer header, say),
// so this reads the response body and splits it into frames. It reads one connection; reconnecting is the caller's.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface OpenEventStreamOptions {
  fetch: FetchLike
  /** Aborting ends the stream and resolves the promise. */
  signal: AbortSignal
  /** Called once the server has answered 2xx, before the first frame. */
  onOpen: () => void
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

/** Resolves when the stream ends or `signal` aborts; rejects on a network error or a non-2xx answer. */
export async function openEventStream(url: string, options: OpenEventStreamOptions): Promise<void> {
  const { signal } = options
  try {
    const response = await options.fetch(url, {
      headers: { accept: 'text/event-stream' },
      signal,
    })
    if (!response.ok || response.body === null)
      throw new Error(`no event stream: ${response.status}`)
    options.onOpen()
    const decoder = new TextDecoder()
    const feed = frameParser(options.onEvent)
    // oxlint-disable-next-line basalt/data-primitive -- this is the fetch reader itself, UI-free and without basalt-ui; no basalt-ui gap
    const reader = response.body.getReader()
    // A host's fetch may not pass the signal on, so abort ends the read here too.
    const cancel = (): void => void reader.cancel().catch(() => undefined)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        feed(decoder.decode(value, { stream: true }))
      }
    } finally {
      signal.removeEventListener('abort', cancel)
      cancel()
    }
  } catch (error) {
    if (!signal.aborted) throw error
  }
}
