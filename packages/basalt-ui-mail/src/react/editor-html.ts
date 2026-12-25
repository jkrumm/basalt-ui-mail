/**
 * The HTML the composer emits and its plain text alternative (docs/spikes/editor.md): `serialise` rewrites editor or
 * draft HTML into the mail subset, `toText` derives the text from that subset. Both parse into an inert document.
 */
const KEEP = new Set([
  'p',
  'br',
  'strong',
  'em',
  'u',
  's',
  'a',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'h1',
  'h2',
  'h3',
])
const RENAME: Record<string, string> = {
  b: 'strong',
  i: 'em',
  del: 's',
  strike: 's',
  h4: 'h3',
  h5: 'h3',
  h6: 'h3',
}
const DROP = new Set(['head', 'script', 'style', 'title', 'template', 'meta', 'img'])
const BLOCK = new Set(['div', 'tr', 'table', 'section', 'article'])
const BLOCKS = 'p,ul,ol,blockquote,pre,h1,h2,h3,div,table'
const HREF = /^(https?:|mailto:|tel:)/i
const TEXT_NODE = 3

const isElement = (node: Node): node is Element => node.nodeType === 1

function copy(from: Node, to: Node, doc: Document): void {
  for (const child of from.childNodes) {
    if (child.nodeType === TEXT_NODE) {
      to.appendChild(doc.createTextNode(child.textContent ?? ''))
      continue
    }
    if (!isElement(child)) continue
    const tag = child.tagName.toLowerCase()
    if (DROP.has(tag)) continue
    let name = RENAME[tag] ?? tag
    // A layout block that holds only inline content reads as a paragraph; anything else is unwrapped.
    if (BLOCK.has(name)) name = child.querySelector(BLOCKS) || !child.textContent?.trim() ? '' : 'p'
    const parent = child.parentElement?.tagName.toLowerCase() ?? ''
    const nested = (RENAME[parent] ?? '') === name
    const href = name === 'a' ? (child.getAttribute('href') ?? '') : ''
    if (!KEEP.has(name) || nested || (name === 'a' && !HREF.test(href))) {
      copy(child, to, doc)
      continue
    }
    const element = doc.createElement(name)
    if (href) element.setAttribute('href', href)
    copy(child, element, doc)
    // Mail clients give an empty paragraph no height, so a typed blank line needs its break.
    if (name === 'p' && !element.hasChildNodes()) element.appendChild(doc.createElement('br'))
    to.appendChild(element)
  }
}

export function serialise(html: string): string {
  // oxlint-disable-next-line basalt/untrusted-markdown -- an inert parse that rewrites into the mail subset, nothing is rendered: no basalt-ui gap
  const source = new DOMParser().parseFromString(html, 'text/html')
  const out = document.implementation.createHTMLDocument('')
  copy(source.body, out.body, out)
  return out.body.innerHTML
}

function inline(node: Node): string {
  if (node.nodeType === TEXT_NODE) return node.textContent ?? ''
  if (!isElement(node)) return ''
  if (node.tagName === 'BR') return '\n'
  const inner = [...node.childNodes].map(inline).join('')
  if (node.tagName !== 'A') return inner
  const href = (node.getAttribute('href') ?? '').replace(/^mailto:/, '')
  return href === inner ? inner : `${inner} <${href}>`
}

function block(element: Element): string {
  if (element.tagName === 'UL' || element.tagName === 'OL') {
    return [...element.children]
      .map((item, index) => {
        const marker = element.tagName === 'UL' ? '- ' : `${index + 1}. `
        return marker + blocks(item).replace(/\n+/g, `\n${' '.repeat(marker.length)}`)
      })
      .join('\n')
  }
  if (element.tagName === 'BLOCKQUOTE') return blocks(element).replace(/^/gm, '> ')
  return inline(element)
}

function blocks(parent: Element): string {
  const parts: string[] = []
  let run = ''
  const flush = () => {
    if (run.trim()) parts.push(run.trim())
    run = ''
  }
  for (const child of parent.childNodes) {
    if (isElement(child) && /^(P|UL|OL|BLOCKQUOTE|PRE|H[1-3])$/.test(child.tagName)) {
      flush()
      parts.push(block(child))
    } else run += inline(child)
  }
  flush()
  return parts.join('\n\n')
}

export function toText(html: string): string {
  // oxlint-disable-next-line basalt/untrusted-markdown -- reads the text of an inert parse, nothing is rendered: no basalt-ui gap
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  return blocks(parsed.body)
}

/** Plain text as the paragraphs the editor reads, everything escaped. */
export function textToHtml(text: string): string {
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return escaped
    .split('\n')
    .map((line) => `<p>${line}</p>`)
    .join('')
}
