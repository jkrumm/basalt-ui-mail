// Server-side sanitising on Bun, no DOM library: two candidates behind one set of allow lists.
import postcss from 'postcss'
import sanitizeHtml from 'sanitize-html'
import xss from 'xss'

export const TAGS = (
  'a abbr acronym address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del ' +
  'details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ' +
  'ol p pre q s samp section small span strike strong style sub summary sup table tbody td tfoot th thead tr tt u ul var wbr'
).split(' ')

export const GLOBAL_ATTRS = ['align', 'class', 'dir', 'id', 'lang', 'style', 'title']

export const TAG_ATTRS: Record<string, string[]> = {
  a: ['href', 'name', 'target', 'rel'],
  blockquote: ['cite', 'type'],
  col: ['span', 'width'],
  colgroup: ['span', 'width'],
  div: ['bgcolor'],
  font: ['color', 'face', 'size'],
  img: ['src', 'alt', 'width', 'height', 'border'],
  li: ['value'],
  ol: ['start', 'type'],
  table: ['bgcolor', 'border', 'cellpadding', 'cellspacing', 'height', 'width'],
  tbody: ['valign'],
  td: ['bgcolor', 'colspan', 'height', 'nowrap', 'rowspan', 'valign', 'width'],
  th: ['bgcolor', 'colspan', 'height', 'nowrap', 'rowspan', 'scope', 'valign', 'width'],
  tr: ['bgcolor', 'height', 'valign'],
}

export const CSS_PROPERTIES = (
  'background-color border border-bottom border-bottom-color border-bottom-style border-bottom-width border-collapse ' +
  'border-color border-left border-left-color border-left-style border-left-width border-radius border-right ' +
  'border-right-color border-right-style border-right-width border-spacing border-style border-top border-top-color ' +
  'border-top-style border-top-width border-width box-sizing clear color direction display float font font-family ' +
  'font-size font-style font-variant font-weight height letter-spacing line-height list-style list-style-type margin ' +
  'margin-bottom margin-left margin-right margin-top max-height max-width min-height min-width opacity overflow ' +
  'overflow-wrap padding padding-bottom padding-left padding-right padding-top table-layout text-align ' +
  'text-decoration text-indent text-overflow text-transform vertical-align visibility white-space width word-break ' +
  'word-spacing word-wrap background'
).split(' ')

const CSS_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'calc'])

export interface SanitiseOptions {
  /** Content-ID to data: URI. */
  cids?: Record<string, string>
  /** Set once the sender is allowed: rewrites a remote image to the proxy. */
  proxy?: (url: string) => string
}

export interface Sanitised {
  html: string
  /** The mail sets a color of its own. */
  ownColors: boolean
}

function safeValue(value: string): boolean {
  if (value.includes('\\') || value.includes('<')) return false
  return [...value.matchAll(/([\w-]*)\s*\(/g)].every((match) => CSS_FUNCTIONS.has((match[1] ?? '').toLowerCase()))
}

/** Filters a style block or a style attribute. A parse error drops all of it. */
export function filterCss(css: string): string {
  try {
    const root = postcss.parse(css)
    root.walkAtRules((rule) => {
      if (rule.name.toLowerCase() !== 'media' || !safeValue(rule.params.replace(/[()]/g, ' '))) rule.remove()
    })
    root.walkRules((rule) => {
      if (rule.selector.includes('\\') || rule.selector.includes('<')) rule.remove()
    })
    root.walkComments((comment) => void comment.remove())
    root.walkDecls((decl) => {
      if (!CSS_PROPERTIES.includes(decl.prop.toLowerCase()) || !safeValue(decl.value)) decl.remove()
    })
    return root.toString()
  } catch {
    return ''
  }
}

/** Neither library filters what is inside a style block. */
function filterStyleBlocks(html: string, decode: (css: string) => string): string {
  return html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_all, attrs: string, css: string) => {
    return `<style${attrs}>${filterCss(decode(css))}</style>`
  })
}

const COLOR_DECLARATION = /(?:^|[{;"'\s])(?:color|background|background-color)\s*:|\s(?:bgcolor|color)\s*=/i

/** Looks at tags and style blocks, never at the mail's text. */
function hasOwnColors(html: string): boolean {
  const markup = [...html.matchAll(/<[^>]*>|<style[^>]*>[\s\S]*?<\/style>/gi)].map((match) => match[0])
  return markup.some((part) => COLOR_DECLARATION.test(part))
}

function imageSource(src: string, options: SanitiseOptions): string | undefined {
  if (/^data:image\/(?:png|jpe?g|gif|webp);/i.test(src)) return src
  if (src.startsWith('cid:')) return options.cids?.[src.slice(4)]
  if (/^https?:\/\//i.test(src)) return options.proxy?.(src)
  return undefined
}

function linkTarget(href: string): string | undefined {
  return /^(?:https?:|mailto:|tel:|#)/i.test(href.trim()) ? href.trim() : undefined
}

export function withSanitizeHtml(input: string, options: SanitiseOptions = {}): Sanitised {
  const html = sanitizeHtml(input, {
    allowedTags: TAGS,
    allowedAttributes: { ...TAG_ATTRS, '*': GLOBAL_ATTRS },
    allowVulnerableTags: true,
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data', 'http', 'https'] },
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    nonTextTags: ['script', 'textarea', 'option', 'noscript', 'title', 'xmp'],
    transformTags: {
      // The mail's body becomes a div, so its background and classes survive the frame's own body.
      body: (_tag, attribs) => {
        const { bgcolor, style, ...rest } = attribs
        const merged = [bgcolor && `background-color:${bgcolor}`, style].filter(Boolean).join(';')
        return { tagName: 'div', attribs: merged ? { ...rest, style: merged } : rest }
      },
      '*': (tagName, attribs) => {
        const next = { ...attribs }
        if (next['style'] !== undefined) next['style'] = filterCss(next['style'])
        if (tagName === 'img') {
          const src = imageSource(next['src'] ?? '', options)
          if (src) next['src'] = src
          else delete next['src']
        }
        if (tagName === 'a') {
          const href = linkTarget(next['href'] ?? '')
          if (href) next['href'] = href
          else delete next['href']
          next['target'] = '_blank'
          next['rel'] = 'noopener noreferrer'
        }
        return { tagName, attribs: next }
      },
    },
  })
  // `textFilter` is never called for style text, so blocks are filtered on the output.
  const filtered = filterStyleBlocks(html, (css) => css)
  return { html: filtered, ownColors: hasOwnColors(filtered) }
}

const escapeAttr = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export function withXss(input: string, options: SanitiseOptions = {}): Sanitised {
  const whiteList = Object.fromEntries(TAGS.map((tag) => [tag, [...GLOBAL_ATTRS, ...(TAG_ATTRS[tag] ?? [])]]))
  const filtered = new xss.FilterXSS({
    whiteList,
    stripIgnoreTag: true,
    stripIgnoreTagBody: ['script', 'textarea', 'option', 'noscript', 'title', 'xmp'],
    allowCommentTag: false,
    css: false,
    safeAttrValue: (tag, name, value) => {
      if (name === 'style') return escapeAttr(filterCss(value))
      if (tag === 'img' && name === 'src') return escapeAttr(imageSource(value, options) ?? '')
      if (tag === 'a' && name === 'href') return escapeAttr(linkTarget(value) ?? '')
      if (tag === 'a' && name === 'target') return '_blank'
      if (tag === 'a' && name === 'rel') return 'noopener noreferrer'
      return escapeAttr(value)
    },
  }).process(input)
  // xss escapes style text too, which would break every child combinator.
  const unescape = (css: string): string => css.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
  const html = filterStyleBlocks(filtered, unescape).replace(/<a(?=[\s>])/gi, '<a target="_blank" rel="noopener noreferrer"')
  return { html, ownColors: hasOwnColors(html) }
}
