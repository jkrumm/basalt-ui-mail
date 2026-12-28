# Writing and sending mail

This release makes writing and sending mail safer: a recipient field sends to what stands in it or stops the send, and a mail being written is kept when its saved draft is gone. If you implement `MailSource`, a draft save with another account must move the draft there; the conformance suite tests it.
