/**
 * `HtmlFrame`: one HTML mail body in a sealed frame. The frame runs no script and submits no form, its policy
 * loads nothing from outside, and a link opens a new tab with no opener and no referrer. It takes HTML the source
 * sanitised and cleans nothing itself; the seal is what holds when the source did not. The measured behaviour is
 * `docs/spikes/html.md`.
 *
 * The frame grows to its content and never pans: on a narrow frame a table with a pixel width takes the frame's,
 * and a mail still wider than the frame is shrunk to fit it. A key or pointer event over the body happens in the frame's own document, so a
 * copy is dispatched on the frame element, where the app's hotkeys and gestures see it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { vars } from 'basalt-ui/core/cn'
import { Button } from 'basalt-ui/ui/button'

export type HtmlFrameProps = {
  /** Sanitised by the source. */
  html: string
  /** Names the frame for assistive tech. */
  title: string
  /** Remote images the source left out of `html`; above 0 a line says so. */
  blockedImages: number
  /** Asks the source for this sender's images. Without it the line has no button. */
  onShowImages: (() => void) | undefined
  /** The origin of the source's image proxy, allowed once nothing is blocked. Without it no remote image loads. */
  imageOrigin?: string | undefined
  /** A key pressed over the body. Without it the key is dispatched on the frame element. */
  onKey?: ((event: KeyboardEvent) => void) | undefined
}

/** The frame element's `p-3`: around the body rather than on it, so a body as high as the frame stays that high. */
const PADDING = 12

/** The link schemes the source keeps; a relative address would resolve against the app's own. */
const LINK = /^\s*(https?:|mailto:|tel:)/i
const COLOR = /(^|[;{\s])(color|background(-color|-image)?)\s*:/i
const TAG = /<[a-z][^>]*>/gi
const STYLE_BLOCK = /<style[^>]*>([\s\S]*?)<\/style>/gi
const STYLE_ATTRIBUTE = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const COLOR_ATTRIBUTE = /\s(bgcolor|color)\s*=/i
const KEY_EVENTS = ['keydown', 'keyup'] as const
const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const

type Theme = { canvas: string; ink: string; scheme: 'light' | 'dark' }

const SHEET: Theme = { canvas: 'white', ink: 'black', scheme: 'light' }

function originOf(address: string | undefined): string | null {
  if (address === undefined) return null
  try {
    const { protocol, origin } = new URL(address)
    return protocol === 'https:' || protocol === 'http:' ? origin : null
  } catch {
    return null
  }
}

function cspOf(imageOrigin: string | null): string {
  const images = imageOrigin === null ? 'data:' : `data: ${imageOrigin}`
  return `default-src 'none'; style-src 'unsafe-inline'; img-src ${images}; form-action 'none'; base-uri 'none'`
}

/** Whether the mail colors anything itself. Read from its tags and style blocks, so the word in its text does not count. */
function hasOwnColors(html: string): boolean {
  const styles = [...html.matchAll(STYLE_BLOCK)].map((match) => match[1] ?? '')
  const tags = html.match(TAG) ?? []
  for (const tag of tags) {
    if (COLOR_ATTRIBUTE.test(tag)) return true
    const style = STYLE_ATTRIBUTE.exec(tag)
    styles.push(style?.[1] ?? style?.[2] ?? '')
  }
  return styles.some((style) => COLOR.test(style))
}

function srcdocOf(html: string, theme: Theme, csp: string): string {
  return [
    '<!doctype html><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="referrer" content="no-referrer"><base target="_blank">',
    `<style>:root{color-scheme:${theme.scheme}}html{overflow-y:auto;height:auto!important}`,
    'body{margin:0!important;display:flow-root;overflow-x:auto;height:auto!important;min-height:0!important;',
    `background:${theme.canvas};color:${theme.ink};font:14px/1.5 system-ui,sans-serif}`,
    'img{max-width:100%;height:auto}',
    // A newsletter's 600 px table reads better reflowed than shrunk; a percentage width stays the mail's own.
    '@media (max-width:480px){table[width]:not([width$="%"]){width:100%!important}}</style><body>',
    html,
  ].join('')
}

/** The app's canvas and ink where `element` stands, read again when the theme changes. */
function useTheme(element: HTMLElement | null): Theme | null {
  const [theme, setTheme] = useState<Theme | null>(null)
  useLayoutEffect(() => {
    if (element === null) return
    const read = (): void => {
      const style = getComputedStyle(element)
      const canvas = style.getPropertyValue('--basalt-canvas').trim()
      const ink = style.getPropertyValue('--basalt-ink').trim()
      const scheme = style.getPropertyValue('color-scheme').includes('dark') ? 'dark' : 'light'
      const next: Theme = canvas === '' || ink === '' ? SHEET : { canvas, ink, scheme }
      setTheme((last) =>
        last?.canvas === next.canvas && last.ink === next.ink && last.scheme === next.scheme
          ? last
          : next,
      )
    }
    read()
    const observer = new MutationObserver(read)
    // Ancestors only: the frame writes its own wrapper's style whenever it measures.
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      observer.observe(node, { attributeFilter: ['data-theme', 'class', 'style'] })
    }
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    media?.addEventListener('change', read)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', read)
    }
  }, [element])
  return theme
}

/** Sends a link of the mail to a new tab, whatever the mail named as its target. */
function guardLink(event: Event): void {
  const link = (event.target as Element).closest?.('a, area')
  if (!link) return
  const href = link.getAttribute('href') ?? link.getAttribute('xlink:href')
  if (href === null) return
  if (href.startsWith('#')) {
    event.preventDefault()
    link.ownerDocument.getElementById(href.slice(1))?.scrollIntoView()
    return
  }
  if (!LINK.test(href)) event.preventDefault()
  link.setAttribute('target', '_blank')
  link.setAttribute('rel', 'noopener noreferrer')
}

/** Shrinks a body wider than its frame until all of it shows: a sealed frame gives no other sign that it pans. */
function fit(body: HTMLElement): void {
  body.style.removeProperty('zoom')
  const { clientWidth, scrollWidth } = body
  if (scrollWidth > clientWidth) body.style.setProperty('zoom', String(clientWidth / scrollWidth))
}

/** Listens inside the frame's document. Returns how to stop watching its size. */
function wire(
  frame: HTMLIFrameElement,
  doc: Document,
  onKey: () => HtmlFrameProps['onKey'],
): () => void {
  // Measured with the frame collapsed: a mail sized in `vh` would otherwise grow from its own last height, without
  // end. The wrapper keeps that height meanwhile, so the app's page does not jump.
  const size = (): void => {
    const wrapper = frame.parentElement
    if (wrapper) wrapper.style.minHeight = `${wrapper.offsetHeight}px`
    frame.style.height = '0px'
    fit(doc.body)
    const height = Math.ceil(doc.body.getBoundingClientRect().height)
    frame.style.height = `${height + 2 * PADDING}px`
    wrapper?.style.removeProperty('min-height')
  }
  const forward = (event: Event, copy: Event): void => {
    if (!frame.dispatchEvent(copy)) event.preventDefault()
  }
  doc.addEventListener('click', guardLink, true)
  doc.addEventListener('auxclick', guardLink, true)
  for (const type of KEY_EVENTS) {
    doc.addEventListener(type, (event) => {
      const handler = onKey()
      if (handler === undefined) forward(event, new KeyboardEvent(type, event))
      else if (type === 'keydown') handler(event)
    })
  }
  for (const type of POINTER_EVENTS) {
    doc.addEventListener(type, (event) => {
      const box = frame.getBoundingClientRect()
      forward(
        event,
        new PointerEvent(type, {
          bubbles: true,
          cancelable: event.cancelable,
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          isPrimary: event.isPrimary,
          button: event.button,
          buttons: event.buttons,
          clientX: box.left + PADDING + event.clientX,
          clientY: box.top + PADDING + event.clientY,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        }),
      )
    })
  }
  doc.addEventListener('load', size, true)
  const observer = new ResizeObserver(size)
  observer.observe(doc.body)
  size()
  return () => observer.disconnect()
}

/** The frame element of one document; a new `srcdoc` takes a new element. */
function Sealed({
  srcdoc,
  theme,
  title,
  onKey,
}: {
  srcdoc: string
  theme: Theme
  title: string
  onKey: HtmlFrameProps['onKey']
}): ReactElement {
  const ref = useRef<HTMLIFrameElement>(null)
  const key = useRef(onKey)
  const wired = useRef<{ doc: Document; stop: () => void } | null>(null)

  useLayoutEffect(() => {
    key.current = onKey
  }, [onKey])

  /** True once the frame holds the mail's document and it is wired. */
  const attach = useCallback((): boolean => {
    const frame = ref.current
    const doc = frame?.contentDocument
    if (!frame || !doc?.body || doc.URL !== 'about:srcdoc') return false
    if (wired.current?.doc !== doc) {
      wired.current?.stop()
      wired.current = { doc, stop: wire(frame, doc, () => key.current) }
    }
    return true
  }, [])

  // The frame's load waits for every image; wiring as soon as the document stands keeps links and size right.
  useEffect(() => {
    let pending = 0
    const tick = (): void => {
      if (!attach()) pending = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(pending)
      wired.current?.stop()
      wired.current = null
    }
  }, [attach])

  return (
    <iframe
      ref={ref}
      title={title}
      // Never let this run scripts: beside `allow-same-origin` a mail script could then lift the sandbox.
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={srcdoc}
      onLoad={attach}
      className="box-border block w-full rounded-chip border-0 bg-(--sheet) p-3"
      style={vars({ '--sheet': theme.canvas })}
    />
  )
}

export function HtmlFrame({
  html,
  title,
  blockedImages,
  onShowImages,
  imageOrigin,
  onKey,
}: HtmlFrameProps): ReactElement {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const app = useTheme(node)
  const ownColors = useMemo(() => hasOwnColors(html), [html])
  // A colored mail was written for a white page; a plain one follows the app.
  const theme = ownColors ? SHEET : app
  const origin = blockedImages > 0 ? null : originOf(imageOrigin)
  const srcdoc = theme === null ? null : srcdocOf(html, theme, cspOf(origin))

  return (
    <div ref={setNode} data-slot="html-frame" className="flex min-w-0 flex-col gap-2">
      {blockedImages > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>Remote images are hidden.</span>
          {onShowImages !== undefined && (
            <Button variant="link" size="sm" onClick={onShowImages}>
              Show for this sender
            </Button>
          )}
        </div>
      )}
      {theme !== null && srcdoc !== null && (
        <Sealed key={srcdoc} srcdoc={srcdoc} theme={theme} title={title} onKey={onKey} />
      )}
    </div>
  )
}
