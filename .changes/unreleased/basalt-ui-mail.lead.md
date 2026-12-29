# Send closes the mail, and one message follows it

Send now closes the mail at once, and one message follows it to the end: Sending with Undo, then Sending, then Sent, Not sent or Not confirmed. Undo opens the mail again with everything in it. If you mount `Composer` yourself, unmount it on `onClose` and open the draft again from the new `onOpenDraft`.
