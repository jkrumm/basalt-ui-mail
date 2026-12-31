# basalt-ui-mail — Agent Instructions

A mail client frontend for React in the basalt-ui look: one published package, `packages/basalt-ui-mail`. It draws
mail from a source the consumer plugs in (`MailSource`, `src/core/source.ts`; every implementation passes
`mailSourceConformance`); it is no mail server and stores no mail.

## Design system — read DESIGN.md

Read `DESIGN.md` before any UI work: it records this repo's deltas on the `basalt-*` rules in `.claude/rules/`. The
managed block at the end of this file is owned by `basalt-ui sync`; never hand-edit it.

## Validate

Run `make check` (everything) or `make check-fast` (no package build) bare, never under a `factory slot run` of your
own: the test step takes its own slot. `make check` installs from the lockfile, runs `bun run fmt:check`,
`bun run lint:basalt` (`bun lint`, `basalt-ui lint`, `doctor` and `sync --check`) and `bun run typecheck` (`bun check`, with
core and seed checked again with no DOM and no Node types), all bare; then the step `make light` (`bun test`, in the test
slot) and then the build. The test script bails at the first failure, so a red run does not wait out every
broken test; `bun test --isolate <file>` lists all of one file's failures. CI's `check.yml` runs `make check` and nothing else. No step
starts a browser.
`tests/readme.test.ts` type-checks the `ts` and `tsx` fences of the root README, which the release packs into the package.
A test that opens a menu or sheet imports `tests/setup/dom.ts` first, which is why the suite runs with `--isolate`.
After a change to `src/react/html-frame.tsx`, run `bun packages/basalt-ui-mail/tests/frame/frame.measure.ts`
(Playwright's Chromium and WebKit): hostile mail must run no script, make no request and move no page.

## What each area may import

Paths are under `packages/basalt-ui-mail/src`; `tests/core/boundary.test.ts` enforces the table, and a new directory
gets its row there and here. The exports are `.`, `./core`, `./seed`, `./http`, `./elysia`, `./react`, `./styles.css`.

| Area                       | Imports                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `core`                     | its own files and declared `dependencies`; no `node:`, `bun:`, DOM or runtime names |
| `seed`                     | as `core`, plus `core`                                                              |
| `http`, `react`, `queries` | no `node:` or `bun:`                                                                |
| `elysia`                   | no `react`, `node:` or `bun:`                                                       |

A dependency core needs goes in `dependencies`, never in `peerDependencies`. The peers (`@tanstack/react-query`,
`basalt-ui`, `elysia`, `react`, `react-dom`, `tailwindcss`) are optional. `queries` has no export of its own: it holds
every query of `MailPage`, as basalt-ui's `query-home` rule asks.

## Demo

`apps/demo` mounts `MailPage` over `createMemorySource` and `seedMail`, on the package's source, not its dist.
`?send=failed` or `?send=unconfirmed` makes every send end that way, once its undo window has passed.
`?box-nav=host` shows the page with its boxes left to the host. After a
change to a part: `cd apps/demo && bun run build && rm -rf shots-r && ./node_modules/.bin/basalt-ui shot / '/?c=first'
'/?tab=waiting' '/?tab=done' --dist dist --out shots-r && ./node_modules/.bin/basalt-ui shot detect --out shots-r`, and
look at the frames. A menu, popover or sheet opens in a portal, which the tests cannot show: check it here.

The demo is https://mail.basalt-ui.com: static assets on the Worker `mail-web` (`infra/alchemy.run.ts`, no Worker code,
no API). `deploy-web.yml` deploys it on a push to master that touches it, and `make verify` proves it is live. The
hostname is attached once, not by the stack. Roll back: revert the commit and push.

## Release

A merge is not a release: `make release-dry PKG=basalt-ui-mail` previews, `make release PKG=basalt-ui-mail` releases
`origin/master` (`gh` signed in, a green `check` run on its head, the version typed to confirm). Both run
`basalt-release` of `basalt-config`, which holds the release rule and its tests; change the rule there. Exit 3 means
published and npm still serves the previous version: do not release again. Nobody dispatches `release.yml` or
`publish.yml` by hand.

- Version: from the conventional commits that touch the package since its tag `basalt-ui-mail@<version>`; a package's
  first is 1.0.0, and while the major is 0 a breaking commit bumps the minor. The tree holds `0.0.0`, the tag is the version.
- Notes: changie fragments, one per user-visible change (`bunx changie new --projects basalt-ui-mail`). A first,
  minor or major release also needs `.changes/unreleased/basalt-ui-mail.lead.md`. The GitHub releases are the changelog.
- npm trusts this repo's `publish.yml` by file name: renaming it stops publishing. No npm token exists. A package
  name npm does not have yet is set up once: `npm login`, publish an empty 0.0.0 placeholder under that name (npm
  trusts a publisher only on a package that exists), then
  `npm trust github <package> --repo <owner>/<repo> --file publish.yml --allow-publish --yes` (npm 11.15 or later),
  and release within two days or npm drops the publisher.
- A red `publish.yml` leaves a tag npm lacks: `make release` publishes it again while no newer releasing commit exists.

<!-- basalt:begin 3.90.0 -->

## basalt-ui (managed — do not hand-edit)

Refreshed by `basalt-ui sync`, profile `parts`. Edit `DESIGN.md`, not this block.

**Precedence** (highest wins): `DESIGN.md` > the `basalt-*` rules > the `basalt-*` skills > any other advice. Restraint over a bold aesthetic on app screens; on a path under `marketing` in `.basalt/manifest.json` the order is DESIGN.md, then the owner's verdicts, then the `basalt-*` rules.

**Installed:** the `basalt-*` rules in `.claude/rules/` (Claude Code loads each by its paths; any other agent reads the one whose paths match before it edits); skills `/basalt-design`, `/basalt-charts`, `/basalt-app` in `.claude/skills/` (Claude Code); the `basalt-design-reviewer` subagent.

A command's result is a `notify` toast, never a line in the page flow; one that must stay is inline. Action buttons take an icon (`lucide-react`).

**Run the local bin** (`./node_modules/.bin/basalt-ui`; in a workspace the app package's), never `bunx`, `init` included. `.basalt/hook.mjs` lints each edit in Claude Code as it is written and refuses an edit of a managed file. `bun run check` is the gate.

**A defect in basalt-ui:** send it with a minimal reproduction (file, command, output) to the tracker in `bugs.url` of `node_modules/basalt-ui/package.json`. Never patch it locally: no edit under `node_modules`, no local copy of a part, and a waiver only where the `basalt-*ui` rule allows one.

<!-- basalt:end -->
