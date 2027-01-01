# Feature: Files and links

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2027-01-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** none
**Purpose:** Adding files to cards, comments and messages, and what an address in a text turns into.

## What it does (user's words)

"I paste a screenshot into a comment, or drop a PDF on a card. Pictures, PDFs,
videos and sound open right there, large, and I can download them. When somebody
writes a link, I see what it leads to before I open it. And when I put the link of a
message into another chat, everyone there can read that one message."

## Rules & limits

**Files** ([ADR-0053](../../decisions/0053-files-are-written-like-mentions.md))

- **Where:** comments, board chats, channels, direct messages, and a card itself.
- **Who:** whoever can read the conversation can read its files. Before a file is
  sent, only the person who added it can. Adding one to a card needs edit access.
- **What:** images and PDFs up to 10 MB, video and audio up to 25 MB, five in a
  message, 300 MB in a workspace, 900 MB in all. No SVG and no other types.
- **Pictures** are made smaller on the device, 2000 pixels at most, which also takes
  off where a photo was made. A GIF stays as it is.
- **A file goes with its message:** when the message is deleted, or edited without
  it. On a card it goes when it is taken off. One that was never sent goes after a
  day. The Worker deletes the bytes (`src/server/file-trash.ts`).

**Web links** ([ADR-0052](../../decisions/0052-links-show-where-they-lead.md))

- The first two in a message or comment show the site, the title and a line of their
  page. On a card or in a description the same shows when one points at the link.
- A Worker of its own reads the page (`workers/links/`): public addresses only, 512 KiB,
  five seconds. 60 pages a minute and 1,000 a day for a person, 5,000 a day for all.

**Links into Orbit** ([ADR-0051](../../decisions/0051-answers-quote-and-links-name.md),
[ADR-0059](../../decisions/0059-a-linked-message-is-shared.md))

- An address of a board, card, person, team, tag, channel or message shows as its
  name, for each reader by their own rights.
- **The link of a message shares that one message** with everyone who can read the
  text it stands in: writer, time and files. Three at most in one text, and only what
  its writer can read themselves. Taking the link out ends it.

## Data

- `files` and the private bucket of the same name (`0178`), `file_trash`. A message
  holds `[name](file:<id>)`. Files are read through addresses that work for an hour.
- `message_shares` says which message shares which; a trigger writes it (`0186`), never the app.
- Of web pages nothing is kept in the database: Cloudflare keeps an answer for a day,
  the device for a week. How often somebody asked is counted (`0180`).

## Web surface

- Adding: pick, paste or drop (`src/components/files/AddFiles.tsx`), and on a card
  `CardFiles.tsx`. Opening: `FileLarge.tsx`; a browser that draws no PDFs offers a tab.
- `/f/<id>` is the link of a file, for whoever can read its message.
- `src/components/board/LinkPreviews.tsx`, `src/components/board/SharedMessages.tsx`.

## MCP surface

`add_file`, `finish_file`, `get_files`, `remove_file`, with the permissions an agent has
for comments, messages and cards (`0179`). Up to 2 MB go in the call; larger ones to an
address it is given. Agents read a link as it is: no preview, no shared message.

## Network & failure behaviour

Offline a file shows its name, not its content, and none can be added. A page that does
not answer leaves a plain link and is tried again later.

## Telemetry

`file_added`, `file_opened`, `link_opened` and `link_copied`: never a name or an address
([data playbook](../data-playbook.md)). The links Worker logs what happened, not the address.

## Known gaps

- Nothing checks files for viruses; only types that browsers show are taken.
- A file put on a card shows to others when they open the card, not at once.
- The data export does not have files, comments or messages.
- About forty full-size videos fill the free storage.

## Checks

`supabase/tests/76_files.test.sql`, `supabase/tests/81_shared_messages.test.sql`,
`src/server/link-preview.test.ts`, `e2e/files.spec.ts`, `e2e/quotes.spec.ts`
