# basalt-ui-mail — Design

Deltas on the shipped `basalt-*` rules; the law lives there.

- The package is parts a consumer's app mounts: the app owns the shell, the accent and the theme.
- `MailPage` has one bar. Drafts is a tab beside the others, never a second bar.
- A queued mail closes its composer, and one toast reports it to the end. While it waits, Drafts holds the Undo, since
  a toast can be dismissed.

## Series

Series: none, the package draws no chart. A series colour is authored in
`packages/basalt-ui-mail/src/basalt.tokens.ts`.
