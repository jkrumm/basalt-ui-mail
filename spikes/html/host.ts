// The app around the frame: a script of its own origin, which a host CSP allows.
import { buildSrcdoc, mountFrame, type FrameOptions, type FrameProbe } from './frame'

declare global {
  interface Window {
    spike: {
      show: (options: Omit<FrameOptions, 'theme'>) => Promise<void>
      probe: () => FrameProbe
    }
  }
}

let current: FrameProbe = { events: {}, resizes: 0, imageLoads: 0 }

window.spike = {
  async show(options) {
    const tokens = getComputedStyle(document.documentElement)
    const theme = {
      background: tokens.getPropertyValue('--basalt-canvas').trim(),
      ink: tokens.getPropertyValue('--basalt-ink').trim(),
      scheme: 'dark' as const,
    }
    const mounted = await mountFrame(document.querySelector('#mail')!, buildSrcdoc({ ...options, theme }))
    current = mounted.probe
  },
  probe: () => current,
}
