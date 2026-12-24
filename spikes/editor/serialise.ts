/** Rewrites any editor's HTML into the mail subset: known tags, a[href] and inline style. */
const KEEP = new Set(['p', 'br', 'strong', 'em', 'u', 's', 'a', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3'])
const RENAME: Record<string, string> = { b: 'strong', i: 'em', del: 's', strike: 's', h4: 'h3', h5: 'h3', h6: 'h3' }
const DROP = new Set(['head', 'script', 'style', 'title', 'template', 'meta', 'img'])
const BLOCK = new Set(['div', 'tr', 'table', 'section', 'article'])
const BLOCKS = 'p,ul,ol,blockquote,pre,h1,h2,h3,div,table'
const HREF = /^(https?:|mailto:|tel:)/i

function copy(from: Node, to: Node, doc: Document): void {
  for (const child of from.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      to.appendChild(doc.createTextNode(child.textContent ?? ''))
      continue
    }
    if (!(child instanceof Element)) continue
    const tag = child.tagName.toLowerCase()
    if (DROP.has(tag)) continue
    let name = RENAME[tag] ?? tag
    // A layout block that holds only inline content reads as a paragraph; anything else is unwrapped.
    if (BLOCK.has(name)) name = child.querySelector(BLOCKS) || !child.textContent?.trim() ? '' : 'p'
    // strong and em wrappers that lexical nests inside b and i collapse into one.
    const nested = child.parentElement && (RENAME[child.parentElement.tagName.toLowerCase()] ?? '') === name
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
  const source = new DOMParser().parseFromString(html, 'text/html')
  const out = document.implementation.createHTMLDocument()
  copy(source.body, out.body, out)
  return out.body.innerHTML
}
