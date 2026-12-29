# Basalt Mail

A mail client frontend for React in the [Basalt UI](https://basalt-ui.com) look. It draws mail from a source you plug in; it is no mail server and stores no mail.

Demo with invented mail: <https://mail.basalt-ui.com>

## The page

`MailPage` is the whole client: tabs, list, open mail, reply and context. It needs React 19.3, Tailwind 4 and [Vite](https://vite.dev) here; this starts it over the in-memory source.

```sh
npm install basalt-ui-mail basalt-ui react react-dom @tanstack/react-query lucide-react tailwindcss
npm install -D vite @vitejs/plugin-react @tailwindcss/vite
```

```ts
// vite.config.ts
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { basalt } from 'basalt-ui/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [react(), tailwindcss(), basalt()] })
```

```css
/* src/index.css; basalt() writes .basalt/sources.css when Vite starts */
@import 'basalt-ui/tailwind.css';
@import '../.basalt/sources.css';
@import 'basalt-ui-mail/styles.css';
```

```html
<!-- index.html -->
<meta name="viewport" content="width=device-width, initial-scale=1" />
<div id="root"></div>
<script type="module" src="/src/main.tsx"></script>
```

```tsx
// src/main.tsx
import './index.css'
import { createMemorySource } from 'basalt-ui-mail/core'
import { MailPage } from 'basalt-ui-mail/react'
import { seedMail } from 'basalt-ui-mail/seed'
import { ToastHost } from 'basalt-ui/page'
import { LucideProvider } from 'lucide-react'
import { createRoot } from 'react-dom/client'

// Make the source once: a new one starts the page from nothing.
const source = createMemorySource({ data: seedMail({ now: new Date() }) })

createRoot(document.getElementById('root')!).render(
  // The icon size and weight of Basalt UI.
  <LucideProvider size={16} strokeWidth={1.5} absoluteStrokeWidth>
    <div className="h-dvh">
      <MailPage source={source} />
    </div>
    {/* Once per app: it carries every Undo. */}
    <ToastHost />
  </LucideProvider>,
)
```

The parts it is made of (list, conversation, context column, composer) are exported from `basalt-ui-mail/react` too.

## Server and client

`mailRoutes` serves any `MailSource` over HTTP and `createHttpMailSource` reads it back, so the page runs over either. The routes need [Elysia](https://elysiajs.com) 2.0.0-rc.5.

```sh
npm install basalt-ui-mail elysia@2.0.0-rc.5
```

```ts
// server.ts, run with: MAIL_TOKEN=secret bun server.ts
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
// client.ts, run with: MAIL_TOKEN=secret bun client.ts
import { createHttpMailSource } from 'basalt-ui-mail/http'

const mail = createHttpMailSource({
  baseUrl: 'http://localhost:3000/api/mail',
  fetch: (input, init) =>
    fetch(input, {
      ...init,
      headers: { ...init?.headers, authorization: `Bearer ${process.env.MAIL_TOKEN}` },
    }),
})

const page = await mail.list({ limit: 3 })
console.log(page.items.map((row) => row.subject))
```

## MailSource

One contract between the parts and your mail. Every method rejects with a `MailError`; `act`, `classify` and `send` take a key, so repeating one of these calls changes nothing.

| Method                    | Does                                                            |
| ------------------------- | --------------------------------------------------------------- |
| `accounts`                | the connected mail accounts                                     |
| `list`, `conversation`    | a page of conversations with counts; one in full                |
| `contacts`                | addresses to write to                                           |
| `act`, `classify`, `undo` | archive, snooze and the like; correct a verdict; reverse either |
| `draft`, `attachment`     | save, read, list and discard drafts; add and remove files       |
| `send`, `outbox`          | queue a draft; what is on its way, and why one did not leave    |
| `senders`, `lists`        | route a sender, allow images; follow a newsletter               |
| `suggest`                 | text for a reply; it sends nothing                              |
| `link`, `unlink`          | tie a conversation to a task or other record                    |
| `watch`                   | hear about changes                                              |

To write your own, start from the types in `basalt-ui-mail/core` (also the package root) and run `mailSourceConformance` and `mailActionsConformance` in your tests. The same entry has `parseQuery` and `formatQuery` for the search box.

## Security

- **HTML mail is shown in a sealed frame.** It runs no script and loads nothing from outside, except through the image proxy you name (`imageOrigin`) once a sender's images are allowed.
- **Your server sanitises.** The package does not sanitise HTML; it frames what a source hands out as `Message.html`, so sanitise it first.
- **The routes check no credentials.** Your host does, for example by throwing a 401 `Response` from `sourceFor`.
- The frame inherits your app's content security policy, which needs at least `style-src 'self' 'unsafe-inline'; img-src 'self' data: <image-proxy-origin>`.

## Licence

[Apache-2.0](https://github.com/jkrumm/basalt-ui-mail/blob/master/LICENSE).
