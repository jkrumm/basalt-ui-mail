# A Drafts tab, and Write starts empty

Unsent mail now has its own Drafts tab, and Write always starts an empty mail. If you embed the client, you have two things to adapt: `MailTab` gains `"drafts"`, and a `MailSource` of your own must answer `updatedAt` on every saved draft.
