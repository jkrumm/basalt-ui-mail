// A server-sent event stream: the headers a proxy needs to pass it through unbuffered, a comment line every
// `heartbeatMs` so an idle connection is not closed (Bun closes one after 10 s), and one cleanup on the first
// abort of a signal or the reader's cancel.

export interface EventStreamOptions {
  /** The stream ends when any of these aborts. */
  signals: AbortSignal[]
  /** A comment line this often; 0 turns it off. */
  heartbeatMs: number
  /** Called once with `send`; returns the cleanup, run once when the stream ends. */
  start: (send: (event: string, data: unknown) => void) => () => void
}

export function eventStream(options: EventStreamOptions): Response {
  const encoder = new TextEncoder()
  let closed = false
  let cleanup: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let output: ReadableStreamDefaultController<Uint8Array> | undefined

  const finish = (): void => {
    if (closed) return
    closed = true
    // A host's signal outlives the stream, so the listener goes with it.
    for (const signal of options.signals) signal.removeEventListener('abort', finish)
    clearInterval(timer)
    cleanup?.()
    try {
      output?.close()
    } catch {
      // Already closed by the reader's cancel.
    }
  }

  const write = (text: string): void => {
    if (!closed) output?.enqueue(encoder.encode(text))
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller
      if (options.signals.some((signal) => signal.aborted)) return finish()
      for (const signal of options.signals) signal.addEventListener('abort', finish, { once: true })
      // JSON holds no line break, so one data line is the whole frame.
      cleanup = options.start((event, data) =>
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
      )
      if (options.heartbeatMs > 0) {
        timer = setInterval(() => write(': heartbeat\n\n'), options.heartbeatMs)
      }
    },
    cancel() {
      finish()
    },
  })
  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  })
}
