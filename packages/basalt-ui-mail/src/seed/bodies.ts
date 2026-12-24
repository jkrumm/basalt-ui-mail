// Message bodies. The html is what a source hands out after sanitising: no script, handler or form, and a
// remote image has lost its `src`.

export interface Body {
  text: string
  html: string | null
  blockedImages: number
}

export function plain(text: string): Body {
  return { text, html: null, blockedImages: 0 }
}

function rich(text: string, html: string, blockedImages = 0): Body {
  return { text, html, blockedImages }
}

function link(href: string, label: string): string {
  return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`
}

/** `reply` above `earlier`, quoted line by line, with the range of the quoted part. */
export function replyTo(
  reply: string,
  earlier: string,
): { text: string; quoted: [number, number][] } {
  const above = `${reply}\n\n`
  const below = earlier
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
  return { text: above + below, quoted: [[above.length, above.length + below.length]] }
}

/** A newsletter laid out in tables, with its own light colors. */
export function newsletter(): Body {
  const story = (title: string, blurb: string): string =>
    `<tr><td style="padding:16px;border-top:1px solid silver"><h2 style="margin:0">${title}</h2>` +
    `<p>${blurb}</p><p>${link('https://tidings.example.org/read', 'Read on')}</p></td></tr>`
  return rich(
    'Lighthouse Tidings\n\nThe tide tables are out. A reader mends a kettle. Soup for a cold week.',
    '<table width="100%" bgcolor="beige" cellpadding="0" cellspacing="0"><tbody><tr><td align="center">' +
      '<table width="600" bgcolor="white" cellpadding="0" cellspacing="0" style="color:black"><tbody>' +
      '<tr><td bgcolor="darkslategray" style="padding:24px;color:white"><h1>Lighthouse Tidings</h1></td></tr>' +
      story('The tide tables are out', 'Print them, pin them, forget them until June.') +
      story('A reader mends a kettle', 'It took three evenings and one borrowed rivet.') +
      story('Soup for a cold week', 'Leeks, barley and more patience than salt.') +
      '</tbody></table></td></tr></tbody></table>',
  )
}

/** A mail that brings its own dark colors. */
export function darkMail(): Body {
  return rich(
    'Night walk on Saturday. Meet at the old pump house at nine.',
    '<div style="background-color:black;color:whitesmoke;padding:24px">' +
      '<h1 style="color:gold">Night walk on Saturday</h1>' +
      '<p>Meet at the old pump house at nine.</p>' +
      `<p style="color:silver">${link('https://walks.example.org/night', 'The route')}</p></div>`,
  )
}

/** Markup with no color anywhere, so it may follow the theme. */
export function colorlessMail(): Body {
  return rich(
    'Here is the list for Friday: trestles, two urns, the long extension lead.',
    '<p>Here is the list for Friday:</p><ul><li>trestles</li><li>two urns</li>' +
      '<li>the long extension lead</li></ul>',
  )
}

/** Remote images the source left out: the tags keep their size and alt text. */
export function blockedImagesMail(): Body {
  return rich(
    'The new lantern collection is here.',
    '<div><h1>The new lantern collection</h1>' +
      '<img alt="A brass lantern" width="560" height="320">' +
      '<img alt="A paper lantern" width="270" height="270">' +
      '<img alt="A storm lantern" width="270" height="270">' +
      `<p>${link('https://deals.example.net/lanterns', 'See the collection')}</p></div>`,
    3,
  )
}

/** A one-pixel GIF. */
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='

export function dataImageMail(): Body {
  return rich(
    'I drew the stamp for the seed packets. Tell me what you think.',
    `<p>I drew the stamp for the seed packets.</p><p><img src="${PIXEL}" alt="The stamp" width="96" ` +
      'height="96"></p><p>Tell me what you think.</p>',
  )
}
