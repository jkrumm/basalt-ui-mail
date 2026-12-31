# A Sent tab and a card after Send

The new Sent tab lists the mail that left, newest first, with mail still on its way on top. A `MailSource` of your own must answer `list({ sent: true })`.

After Send, a card takes the composer's place, showing "Sending" with Undo and then "Sent". It stays until you leave it, and leaving never cancels the send.
