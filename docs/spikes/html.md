# Spike: HTML mail in a sealed frame

A sealed, script-less frame does what the mail view needs. Sanitise mail on the server with `sanitize-html` 2.19.0 plus our own CSS filter.

Parent listeners, auto height and safe links work in both measured engines. The one gap: in unsanitised mail, a `target="_self"` link navigates the frame on click. The sanitiser closes it by forcing `target="_blank"`.

## Results

Measured with Playwright 1.66.1, headless Chromium and WebKit, on macOS. **No real phone and no shipped Safari was
measured**, older Safari versions included.

| Measure | yes | no | Chromium | WebKit |
|-|-|-|-|-|
| M1 nothing runs, submits, navigates the parent or requests an unlisted URL | flags and CSP stand | name the flag or directive that closes it | no | no |
| M2 parent sizes the frame to its content, also after a late image | auto height | fixed height, frame scrolls | yes | yes |
| M3 listeners the parent attaches inside the frame fire (keydown, pointer, click) | keys and swipe work over a body | ui keys and swipe stop at the frame; focus returns to the thread on pointer leave | yes | yes |
| M4 links open a new tab without opener or referrer | base target and rel rewrite | parent handles clicks (needs M3) | yes | yes |
| M5 a sanitiser running on Bun without a DOM library passes every fixture | it is the server's | DOMPurify on jsdom, never on happy-dom | yes | yes |
| M6 a mail with no colors of its own reads in the theme's dark tokens | colored mail stays on a light sheet, plain mail follows the theme | every HTML mail on a light sheet | yes | yes |

- **M1.** Raw mail ran no script, submitted no form, did not move the parent and made no request on render. The
  exception is a click on a `target="_self"` link, which loads the page inside the frame. No sandbox flag stops that.
  What closes it: the sanitiser's `target="_blank"`, and a host CSP whose `frame-src` (or `default-src`) excludes the
  target.
- **M5.** `sanitize-html` passes 15 of 15 fixtures. `xss` 1.0.17 fails one: it cannot rename `<body>`, so the mail's
  background is lost. **Neither library filters the text of a `<style>` block**, and `sanitize-html` never calls
  `textFilter` for it. Without the extra pass, `url()` and `@import` reached the network.

## For the frame (`mail-ui-html`)

- Sandbox: `allow-same-origin allow-popups allow-popups-to-escape-sandbox`. Never `allow-scripts`.
- `srcdoc` carries the CSP, `<meta name="referrer" content="no-referrer">` and `<base target="_blank">`.
- Height is the `body` box, followed by a `ResizeObserver` and a capturing `load` listener. `documentElement` height
  never shrinks below the frame.
- A wide mail must not pan: nothing in the frame says that it does. Up to 480 px the frame's style gives a table with a
  pixel width the frame's, and the parent sets `zoom` on a `body` still wider than the frame before it reads the height.
  `body{overflow-x:auto}` stays, so the overflow is measurable.
- The frame's `load` waits for every image, so the first size arrives late when a remote image is slow.
- The frame cannot read the app's CSS variables. The parent reads the tokens and rebuilds `srcdoc` on a theme change.
- Dark rule: a mail that sets any color stays on a white sheet; one that sets none takes the theme's canvas and ink. A
  colored mail with its own `prefers-color-scheme` query still follows that query, which was not measured.
- Chromium never answers a Playwright mouse move with a held button over a frame. The events arrive; a browser test of
  swipe must not await that call.

## What the host's CSP must allow

The frame inherits the app's CSP on top of its own. Under `default-src 'self'` the mail loses its inline styles and
embedded images. The app needs at least:

```
style-src 'self' 'unsafe-inline'; img-src 'self' data:
```

## Frame CSP

```
default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'
```

The server sends images as `data:` URIs, so an allowed sender needs no wider policy. A source that serves them from a
proxy instead names its origin (`imageOrigin`): the frame appends it to `img-src`, and the host's policy must too.

## Sanitiser (`mail-srv-html`)

`sanitize-html` 2.19.0 (`npm view sanitize-html version`, MIT). Rules beside the lists below:

- `<body>` becomes a `<div>`, and `bgcolor` becomes `background-color`.
- Links keep `http:`, `https:`, `mailto:`, `tel:` and `#`; every link gets `target="_blank" rel="noopener noreferrer"`.
- Images keep `data:image/(png|jpeg|gif|webp)`. `cid:` resolves to a `data:` URI. A remote image loses `src` until the
  sender is allowed; then the server fetches it and it arrives as a `data:` URI.
- The contents of `script`, `noscript`, `textarea`, `option`, `title` and `xmp` are dropped.

Tags:

```
a abbr acronym address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del
details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav
ol p pre q s samp section small span strike strong style sub summary sup table tbody td tfoot th thead tr tt u ul
var wbr
```

Attributes, on every tag: `align class dir id lang style title`. Per tag:

| Tag | Attributes |
|-|-|
| `a` | `href name target rel` |
| `blockquote` | `cite type` |
| `col`, `colgroup` | `span width` |
| `div` | `bgcolor` |
| `font` | `color face size` |
| `img` | `src alt width height border` |
| `li` | `value` |
| `ol` | `start type` |
| `table` | `bgcolor border cellpadding cellspacing height width` |
| `tbody` | `valign` |
| `td` | `bgcolor colspan height nowrap rowspan valign width` |
| `th` | `bgcolor colspan height nowrap rowspan scope valign width` |
| `tr` | `bgcolor height valign` |

CSS properties, in `style` attributes and blocks:

```
background background-color border border-bottom border-bottom-color border-bottom-style border-bottom-width
border-collapse border-color border-left border-left-color border-left-style border-left-width border-radius
border-right border-right-color border-right-style border-right-width border-spacing border-style border-top
border-top-color border-top-style border-top-width border-width box-sizing clear color direction display float font
font-family font-size font-style font-variant font-weight height letter-spacing line-height list-style
list-style-type margin margin-bottom margin-left margin-right margin-top max-height max-width min-height min-width
opacity overflow overflow-wrap padding padding-bottom padding-left padding-right padding-top table-layout text-align
text-decoration text-indent text-overflow text-transform vertical-align visibility white-space width word-break
word-spacing word-wrap
```

- Values: only the functions `rgb`, `rgba`, `hsl`, `hsla` and `calc`. A backslash or `<` drops the declaration.
- At-rules: only `@media`. A selector with a backslash or `<` drops its rule. A parse error drops the whole block.
- `position` is absent, so no overlay survives.

## Run it

The trial code is in the git history. The frame the package ships is measured by
`bun packages/basalt-ui-mail/tests/frame/frame.measure.ts` (`bunx playwright install chromium webkit` once per host).
The fixtures are invented mail in `packages/basalt-ui-mail/tests/frame/fixtures.ts`.
