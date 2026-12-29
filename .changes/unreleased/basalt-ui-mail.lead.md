# Sent tab and sending updates

Send now closes the mail at once, and one message follows it: Sending with Undo, then Sending, then Sent, Not sent or Not confirmed. Undo reopens the mail with everything in it. If you mount `Composer` yourself, unmount it on `onClose` and reopen the draft from the new `onOpenDraft`.
