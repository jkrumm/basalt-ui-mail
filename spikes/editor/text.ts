/** The text/plain alternative, from the mail subset (the output of serialise). */
function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (!(node instanceof Element)) return ''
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
    if (child instanceof Element && /^(P|UL|OL|BLOCKQUOTE|PRE|H[1-3])$/.test(child.tagName)) {
      flush()
      parts.push(block(child))
    } else run += inline(child)
  }
  flush()
  return parts.join('\n\n')
}

export const toText = (html: string): string => blocks(new DOMParser().parseFromString(html, 'text/html').body)
