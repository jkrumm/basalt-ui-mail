# basalt-ui-mail — Design

Deltas on the shipped `basalt-*` rules; the law lives there.

- The package is parts a consumer's app mounts: the app owns the shell, the accent and the theme.
- `MailPage` has one bar and nine boxes, in the order of `MAILBOXES`. The bar draws them as tabs, or leaves them to the
  host (`navigation="host"`) and names the open one; on a phone it draws one menu of them either way. A new kind of
  list is a box beside the others, never a second bar.
- A box carries a count only where its mail waits for the owner or is on its way, and Reading its unread. Updates,
  Done and Everything carry none.
- The account filter narrows every box, the counts and a search. The lines of sends stay, since a send names no account.
- A queued mail turns its composer into a card: the state (Sending with Undo and a line running out, then Sent with
  the time, else Not sent or Not confirmed), the subject, one row of buttons. It stays until the owner leaves it and
  never moves them by itself; leaving never cancels.
- A send has one voice: its card while on screen, else one toast (also a send the page did not make). While it
  waits, Sent holds the Undo, since a toast can be dismissed.
- Sent lists what left by the owner's last mail there, with mail on its way on top; its rows carry no Done or Snooze.

## Series

Series: none, the package draws no chart. A series colour is authored in
`packages/basalt-ui-mail/src/basalt.tokens.ts`.
