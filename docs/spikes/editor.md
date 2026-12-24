# Spike: the mail editor

Three editors got the same minimal composer (bold, italic, link, lists, quote, a quoted reply below), driven at 390 px in Playwright Chromium and WebKit. Reproduce with `cd spikes/editor && bun install && bun measure.ts` (once per host: `bunx playwright install chromium webkit`). Measured 2026-12-24; the outputs land in `spikes/editor/dist/`.

| Measure | Tiptap 3.35.3 | @react-email/editor 1.9.0 | Lexical 0.54.0 |
|-|-|-|-|
| M1 licences MIT or Apache-2.0, dependencies included | pass, 50 packages | fail, 188 packages with ISC, BSD, CC0, 0BSD | pass, 32 packages |
| M2 chunk at most 150 kB gzip | pass, 133.8 kB | fail, 540.4 kB | pass, 143.8 kB |
| M3 output in the mail subset | pass with the serialiser (raw: `a[target]` on pasted links) | pass only with the serialiser (raw: a whole email document with tables and classes) | pass with the serialiser (raw: `span`, `b`, `i`, `li[value]`, `a[rel]`, `a[target]`) |
| M4 typing, paste and link at 390 px, both engines | pass | pass | pass |

@react-email/editor 1.9.2 was a day old and held by the 3-day release cooldown, so 1.9.0 was measured, at its lightest: its `StarterKit` and `composeReactEmail`, without the `EmailEditor` UI.

Choice: Tiptap (it passes all four): `@tiptap/core`, `@tiptap/pm`, `@tiptap/react` and `@tiptap/starter-kit`, each pinned at 3.35.3, in the package's `dependencies` behind the composer's lazy import.

Configure it as `spikes/editor/tiptap.tsx` does: headings 1 to 3, no horizontal rule, no trailing node, links without `target`, `rel` or `class`. The serialiser is `spikes/editor/serialise.ts` (under 100 lines), the plain text `spikes/editor/text.ts`.

## HTML the composer emits

Before saving, the composer passes the editor's `getHTML()` through `serialise.ts`. Only `p`, `br`, `strong`, `em`, `u`, `s`, `a[href]`, `ul`, `ol`, `li`, `blockquote`, `pre`, `code` and `h1`-`h3` remain. Link targets may be `http`, `https`, `mailto` or `tel`.

An empty paragraph keeps a `br`, because mail clients give an empty `p` no height. List items hold a `p`, so the server sets `margin:0` inline on `p` when it builds the MIME.

Word lists paste as paragraphs with a bullet glyph in all three editor candidates.

The subset allows no `start` attribute, so a numbered list that starts at 3 is sent starting at 1.

## Plain-text alternative

`text.ts` derives plain text from the serialised HTML: a blank line between blocks, `- ` and `1. ` lists, `> ` quotes and `label <url>` links. `editor.getText()` would drop link targets and list markers.

## Quoted original

The draft holds only the new text, and the composer shows the original read-only below. At MIME build, the server appends it in a `blockquote`, taken from the message the draft answers. Editing therefore cannot damage it, and the editor never parses hostile mail HTML.

## Not measured

- The phone's virtual keyboard, autocorrect and IME composition: Playwright types as a hardware keyboard.
- Safari on a phone: the WebKit used is Playwright's build.
