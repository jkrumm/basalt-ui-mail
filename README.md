# Basalt Mail

A mail client frontend for React in the [Basalt UI](https://basalt-ui.com) look. It draws mail from a source you plug in; it is no mail server and stores no mail.

`basalt-ui-mail` 0.1.0 gives your server the mail types, the search query parser, an HTTP mail source and the routes that serve one. The list, conversation, context column and composer are exported from `basalt-ui-mail/react`; the assembled mail page is not in this release yet.

## Entry points

- `basalt-ui-mail/core`: the types, the `MailSource` contract, `parseQuery`/`formatQuery`, an in-memory source and conformance cases for your own source.
- `basalt-ui-mail/seed`: invented mail for demos and tests.
- `basalt-ui-mail/http`: `createHttpMailSource` reads a served source back.
- `basalt-ui-mail/elysia`: `mailRoutes` serves any `MailSource`. It needs the optional peer `elysia` 2.0.0-rc.5.

## Example

```ts
// server.ts
import { Elysia } from 'elysia'
import { createMemorySource } from 'basalt-ui-mail/core'
import { mailRoutes } from 'basalt-ui-mail/elysia'
import { seedMail } from 'basalt-ui-mail/seed'

const token = process.env.MAIL_TOKEN
if (!token) throw new Error('MAIL_TOKEN is not set')

const source = createMemorySource({ data: seedMail({ now: new Date() }) })

new Elysia()
  .use(
    mailRoutes({
      sourceFor: (request) => {
        if (request.headers.get('authorization') !== `Bearer ${token}`) {
          throw new Response(null, { status: 401 })
        }
        return source
      },
    }),
  )
  .listen(3000)
```

```ts
// client.ts
import { parseQuery } from 'basalt-ui-mail/core'
import { createHttpMailSource } from 'basalt-ui-mail/http'

const mail = createHttpMailSource({
  baseUrl: 'http://localhost:3000/api/mail',
  fetch: (input, init) =>
    fetch(input, {
      ...init,
      headers: { ...init?.headers, authorization: `Bearer ${process.env.MAIL_TOKEN}` },
    }),
})

console.log(parseQuery('from:ada is:unread').terms)
console.log((await mail.list({ limit: 3 })).items)
```

## Security

The routes check no credentials, so your host must, for example by throwing a 401 `Response` from `sourceFor`.

The package does not sanitise HTML. Your server must sanitise it before a source hands out `Message.html`. The React parts draw it in a sealed frame that runs no script and loads nothing from outside, except the image proxy you name once a sender's images are allowed.

The frame inherits your app's content security policy, which needs at least `style-src 'self' 'unsafe-inline'; img-src 'self' data: <image-proxy-origin>`.

Licence: Apache-2.0.
