# ADR-0051: An answer points at what it answers, and an address reads as its thing

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context

In a busy chat nobody could tell what a message answered, and its author was not
told unless they were mentioned as well. A message had no address of its own that
a person could copy, and a pasted Orbit address stayed a line of letters.

## Decision

- **An answer stores one id**, `messages.reply_to`. It is set when the message is
  sent and never changes. The database takes it only from the same conversation:
  a board's chat or one card's comments.
- **The text is not copied.** What an answer shows is read from the original each
  time, so an edit shows and a deleted original shows no text.
- **Whoever is answered gets one notification**, kind `reply`, that opens the
  answer. Named as well, they get the mention instead. It follows the mention's
  rules: access, the chat's level (`none` keeps it out), do not disturb, work
  hours, push. An answer to what your agent wrote is for you.
- **Every message and comment has a link**, one of the short links there already
  are ([ADR-0036](./0036-navigation-and-app-frame.md)). `/m/:id` is the address
  under a message's chip: it finds the conversation, under the reader's own rights.
- **A pasted Orbit address becomes a mention.** Two new forms are stored:
  `[label](message:<id>)` and `[label](comment:<id>)`. A bare address, from before
  or from an agent, shows as a mention only when the reader's screen knows the
  thing. Nobody learns a name from the server that they could not open.
- **Agents answer the same way**: `reply_to` on `add_comment` and
  `post_board_message`, and in what the lists return.

## Consequences (good, bad, and what this rules out)

- Good: no thread to open or to miss. A conversation stays one list.
- A reader who holds an answer but not its original sees the original as it was
  when the page was read, until it changes live or is read again.
- The label in a stored mention is the writer's words, as for cards. It can name
  something to a reader who cannot open it.
- Rules out: threads, answering across conversations, and copying a quote into the
  text.
