// mail.basalt-ui.com: the demo (apps/demo, invented mail) as static assets on a Cloudflare Worker through Alchemy. CI
// deploys it on a push to master that touches it (.github/workflows/deploy-web.yml); the one stage is `prod`. There is
// no Worker code, no API and no stored state.
// oxlint-disable import/no-default-export -- Alchemy reads the stack from the default export
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import { adopt } from 'alchemy/AdoptPolicy'
import * as RemovalPolicy from 'alchemy/RemovalPolicy'
import * as Effect from 'effect/Effect'

export default Alchemy.Stack(
  'mail',
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    const prod = stage === 'prod'

    const web = yield* Cloudflare.Website.Vite('Web', {
      name: prod ? 'mail-web' : `mail-web-${stage}`,
      rootDir: 'apps/demo',
      assets: { notFoundHandling: 'single-page-application' },
      compatibility: { date: '2026-12-01' },
      // The hostname is attached once by hand, not by the stack; workers.dev stays off on prod.
      workersDev: prod ? false : { enabled: true, previewsEnabled: false },
    }).pipe(adopt(prod), RemovalPolicy.retain(prod))

    return { url: web.url }
  }),
)
