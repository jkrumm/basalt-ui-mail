# A conversation list, and a clean shutdown

`ConversationList`, the first React part in `basalt-ui-mail/react`, has rows showing who, what each mail asks, and Done and Snooze actions. For clean server shutdown, pass `mailRoutes` a `drainSignal` to end every open `/watch` stream.
