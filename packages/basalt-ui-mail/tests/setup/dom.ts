/**
 * A happy-dom window that stands before the first import of a test file. Base UI and basalt-ui choose their layout
 * effect once, at import, by whether a DOM is there: without it no menu or sheet is ever drawn. Import this first.
 * `restoreDom` takes the globals away again.
 */
import { Window } from 'happy-dom'
import { installDomShims } from 'basalt-ui/testing'

const win = new Window({ url: 'http://localhost/' })
const names = [
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLFieldSetElement',
  'HTMLFormElement',
  'HTMLSelectElement',
  'HTMLSlotElement',
  'HTMLTextAreaElement',
  'HTMLIFrameElement',
  'Element',
  'Node',
  'Text',
  'DocumentFragment',
  'MouseEvent',
  'KeyboardEvent',
  'PointerEvent',
  'FocusEvent',
  'Event',
  'CustomEvent',
  'DOMParser',
  'MutationObserver',
  'ResizeObserver',
  'Range',
  'Selection',
  'ShadowRoot',
  'SVGElement',
] as const
const installed: Record<string, unknown> = {
  window: win,
  ...Object.fromEntries(names.map((name) => [name, win[name]])),
  getComputedStyle: win.getComputedStyle.bind(win),
  getSelection: win.getSelection.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  CSS: { escape: (text: string) => text },
  innerWidth: 1280,
  innerHeight: 800,
  IS_REACT_ACT_ENVIRONMENT: true,
}

// happy-dom lays nothing out, and the virtual list draws no row into a height of 0.
for (const size of ['offsetHeight', 'clientHeight'] as const) {
  Object.defineProperty(win.HTMLElement.prototype, size, {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset['slot'] === 'virtual-list' ? 640 : 0
    },
  })
}

const previous = new Map<string, PropertyDescriptor | undefined>()
for (const [key, value] of Object.entries(installed)) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
}

// The pickers' lists are popovers since basalt-ui 3.68.0.
installDomShims()

export function restoreDom(): void {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
}
