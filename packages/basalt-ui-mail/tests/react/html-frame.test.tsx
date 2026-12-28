import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { Window } from 'happy-dom'
import type { ReactElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'

import { HtmlFrame } from '../../src/react/index.ts'
import type { HtmlFrameProps } from '../../src/react/index.ts'

const SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'
const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"

// No global DOM for the suite: this file installs a happy-dom window for its own tests and restores the globals after.
const win = new Window({ url: 'http://localhost/', settings: { disableIframePageLoading: true } })
const installed: Record<string, unknown> = {
  window: win,
  document: win.document,
  navigator: win.navigator,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLFieldSetElement: win.HTMLFieldSetElement,
  HTMLFormElement: win.HTMLFormElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  Event: win.Event,
  MutationObserver: win.MutationObserver,
  ResizeObserver: win.ResizeObserver,
  getComputedStyle: () => ({ getPropertyValue: (name: string) => tokens[name] ?? '' }),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
}
// happy-dom inherits no custom property, so the theme's tokens are handed to the frame's reader directly.
let tokens: Record<string, string> = {}
const previous = new Map<string, PropertyDescriptor | undefined>()

beforeAll(() => {
  for (const [key, value] of Object.entries(installed)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
})

afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

let root: Root | undefined
let container: HTMLElement | undefined

function unmount(): void {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
}

function mount(over: Partial<HtmlFrameProps> = {}, dark = false): HTMLElement {
  unmount()
  const node = document.createElement('div')
  tokens = dark ? { '--basalt-canvas': '#27272a', '--basalt-ink': '#e5e5e9' } : {}
  document.body.append(node)
  container = node
  root = createRoot(node)
  const element: ReactElement = (
    <HtmlFrame
      html="<p>Hello</p>"
      title="Message from Anna Berg"
      blockedImages={0}
      onShowImages={undefined}
      {...over}
    />
  )
  act(() => root?.render(element))
  return node
}

afterEach(unmount)

const frameOf = (node: Element): Element => node.querySelector('iframe') as Element
const srcdocOf = (node: Element): string => frameOf(node).getAttribute('srcdoc') ?? ''
const cspOf = (node: Element): string | undefined =>
  /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(srcdocOf(node))?.[1]

describe('the seal', () => {
  test('the sandbox is exact and the frame is named', () => {
    const node = mount()
    expect(frameOf(node).getAttribute('sandbox')).toBe(SANDBOX)
    expect(frameOf(node).getAttribute('title')).toBe('Message from Anna Berg')
  })

  test('the policy, referrer rule and link target stand before the mail', () => {
    const node = mount()
    const srcdoc = srcdocOf(node)
    expect(cspOf(node)).toBe(CSP)
    const mail = srcdoc.indexOf('<p>Hello</p>')
    for (const head of [
      'Content-Security-Policy',
      '<meta name="referrer" content="no-referrer">',
      '<base target="_blank">',
    ]) {
      expect(srcdoc.indexOf(head)).toBeGreaterThan(-1)
      expect(srcdoc.indexOf(head)).toBeLessThan(mail)
    }
  })
})

describe('remote images', () => {
  test('blocked images are said, and the button asks for them', () => {
    const onShowImages = mock(() => {})
    const node = mount({ blockedImages: 2, onShowImages })
    expect(node.textContent).toContain('Remote images are hidden.')
    const button = [...node.querySelectorAll('button')].find(
      (each) => each.textContent === 'Show for this sender',
    )
    act(() => button?.click())
    expect(onShowImages).toHaveBeenCalledTimes(1)
  })

  test('nothing is said where none is blocked', () => {
    expect(mount().textContent).not.toContain('Remote images')
  })

  test('the proxy origin is allowed once nothing is blocked, and nothing else of its address', () => {
    const node = mount({ imageOrigin: 'https://proxy.example.com/img?x=1; script-src *' })
    expect(cspOf(node)).toBe(
      CSP.replace('img-src data:', 'img-src data: https://proxy.example.com'),
    )
  })

  test('the proxy origin stays out while images are blocked, or where it is no web address', () => {
    expect(cspOf(mount({ blockedImages: 1, imageOrigin: 'https://proxy.example.com' }))).toBe(CSP)
    expect(cspOf(mount({ imageOrigin: 'data:text/html,x' }))).toBe(CSP)
  })
})

describe('the colors', () => {
  test('a plain mail takes the app theme, the word color in its text included', () => {
    const node = mount({ html: '<p title="a">The color: red, bgcolor = none</p>' }, true)
    expect(srcdocOf(node)).toContain('background:#27272a;color:#e5e5e9')
  })

  test('a mail with a color of its own stays on a white sheet', () => {
    for (const html of [
      '<p style="color:#333">a</p>',
      "<p style='margin:0; background: red'>a</p>",
      '<table bgcolor="#000"><tr><td>a</td></tr></table>',
      '<font color="red">a</font>',
      '<style>.a{background-color:#000}</style><p class="a">a</p>',
    ]) {
      expect(srcdocOf(mount({ html }, true))).toContain('background:white;color:black')
    }
  })
})
