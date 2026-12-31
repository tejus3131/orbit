# ADR-0053: Files live in a private bucket and are written into a message like a mention

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

People and agents want to add images, PDFs, video and audio to chats, comments
and cards. The free Supabase plan has 1 GB of storage and 5 GB of traffic a
month, and what is in a private board must stay in it.

## Decision

- **A message stores `[name](file:<id>)`**, as it stores a mention. Sending,
  editing, live updates, offline reading, search and agents need nothing new.
- **One table, one private bucket.** `files` says where a file belongs, who added
  it and what it is; the object has the file's id as its name. Whoever can read
  the conversation can read the file. Before it is sent, only its writer can.
- **The bytes go straight to storage.** `start_file` checks rights, type, size
  and space and makes the place; `finish_file` checks what really arrived.
  Files are read through addresses that work for an hour.
- **Limits:** images and PDFs 10 MB, video and audio 25 MB, five in a message,
  300 MB in a workspace, 900 MB in all. No SVG and no other types: an address
  must not open something that runs.
- **Pictures are made smaller on the device**, 2000 pixels at most, which also
  takes off where a photo was made. A GIF stays as it is.
- **A file goes with its message**, or when it is taken off its card. One that
  was never sent goes after a day. The Worker deletes the bytes, because SQL
  may not.
- **Agents** use `add_file`, `finish_file`, `get_files` and `remove_file`, with
  the permissions they have for comments, messages and cards. Up to 2 MB they
  send in the call; larger ones to an address they are given.

## Consequences (good, bad, and what this rules out)

- Good: a file cannot outlive its message or be read by more people than it.
- A person who has an address can pass it on for an hour.
- Offline shows the name, not the content. Adding needs a connection.
- A file put on a card shows to others when they open the card or come back to
  the window, not at once.
- About forty full-size videos fill the free plan. More space is a paid plan.
- Nothing checks files for viruses. Only types that browsers show are taken.
