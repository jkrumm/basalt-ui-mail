// The frame a mail is drawn in. Browser code: measure.ts bundles it into the host page.

/** Never `allow-scripts`: with `allow-same-origin` a mail script could then remove the sandbox. */
export const SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'

export function buildCsp(imageOrigins: string[] = []): string {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    ['img-src', 'data:', ...imageOrigins].join(' '),
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
}

export interface FrameTheme {
  background: string
  ink: string
  scheme: 'light' | 'dark'
}

export interface FrameOptions {
  html: string
  /** The mail sets a color of its own: it stays on a light sheet. */
  ownColors: boolean
  theme: FrameTheme
  imageOrigins?: string[]
}

const LIGHT_SHEET: FrameTheme = { background: '#ffffff', ink: '#1a1a1a', scheme: 'light' }

export function buildSrcdoc(options: FrameOptions): string {
  const sheet = options.ownColors ? LIGHT_SHEET : options.theme
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${buildCsp(options.imageOrigins)}">`,
    '<meta name="referrer" content="no-referrer"><base target="_blank">',
    `<style>:root{color-scheme:${sheet.scheme}}html{overflow-y:hidden}`,
    `body{margin:0;padding:12px;display:flow-root;overflow-x:auto;background:${sheet.background};color:${sheet.ink};font:14px/1.5 system-ui,sans-serif}`,
    'img{max-width:100%;height:auto}</style></head><body>',
    options.html,
    '</body></html>',
  ].join('')
}

export interface FrameProbe {
  events: Record<string, number>
  resizes: number
  imageLoads: number
}

/** Sizes the frame to its content and counts what reaches listeners the parent attaches. */
export function mountFrame(host: HTMLElement, srcdoc: string): Promise<{ frame: HTMLIFrameElement; probe: FrameProbe }> {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', SANDBOX)
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.style.cssText = 'display:block;width:600px;height:150px;border:0'
  const probe: FrameProbe = { events: {}, resizes: 0, imageLoads: 0 }

  return new Promise((resolve) => {
    frame.addEventListener(
      'load',
      () => {
        const doc = frame.contentDocument
        if (doc?.body) {
          const size = (): void => {
            frame.style.height = `${Math.ceil(doc.body.getBoundingClientRect().height)}px`
          }
          for (const type of ['keydown', 'pointerdown', 'pointermove', 'pointerup', 'touchstart', 'click']) {
            doc.addEventListener(type, () => {
              probe.events[type] = (probe.events[type] ?? 0) + 1
            })
          }
          doc.addEventListener(
            'load',
            () => {
              probe.imageLoads += 1
              size()
            },
            true,
          )
          new ResizeObserver(() => {
            probe.resizes += 1
            size()
          }).observe(doc.body)
          size()
        }
        resolve({ frame, probe })
      },
      { once: true },
    )
    frame.srcdoc = srcdoc
    host.replaceChildren(frame)
  })
}
