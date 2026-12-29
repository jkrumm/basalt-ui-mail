# basalt-ui-mail — Design

Deltas on the shipped `basalt-*` rules; the law lives there.

- The package is parts a consumer's app mounts: the app owns the shell, the accent and the theme.
- `MailPage` has one bar. Drafts is a tab beside the others, never a second bar.
- A queued mail closes its composer, and one toast reports it to the end. While it waits, Sent holds the Undo, since
  a toast can be dismissed.
- Sent lists what left by the owner's last mail there, with mail on its way on top; its rows carry no Done or Snooze.

## Series

Series: none, the package draws no chart. A series colour is authored in
`packages/basalt-ui-mail/src/basalt.tokens.ts`.
