// The app around the frame in frame.measure.ts: bundled for the browser, it mounts one HtmlFrame.
import { createRoot } from 'react-dom/client'

import { HtmlFrame } from '../../src/react/html-frame.tsx'

declare global {
  interface Window {
    show: (html: string) => void
  }
}

const root = createRoot(document.querySelector('#mail')!)

window.show = (html) =>
  root.render(<HtmlFrame html={html} title="mail" blockedImages={0} onShowImages={undefined} />)
