# ADR-0052: A web link shows where it leads, and the server reads the page

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

A web address in a message said nothing about what was behind it. Pages describe
themselves for this purpose (Open Graph: a title, a line, a picture), but a
browser may not read another site's page, and a server that fetches any address
it is given can be turned against private networks.

## Decision

- **At most two previews under a message or comment**, for its first two web
  addresses. Not for code, pictures, Orbit's own pages, or videos that already
  play in the message. A web link on a card or in a description shows the same
  on hover.
- **The Worker reads the page**, only for someone signed in, and at most 60 a
  minute for each person on one Worker instance.
- **Public addresses only**: `http` or `https`, the usual port, a name with a
  dot. No numbers, local names or passwords. Every step of a redirect is checked
  again. Orbit does not read itself.
- **Small and short**: 512 KiB, five seconds, four steps. Only HTML is read.
- **Text stays text.** Title and line are drawn as plain words, never as HTML.
- **Nothing is stored in the database.** Cloudflare keeps an answer for a day,
  the reader's device for a week. A page that did not answer is tried again
  sooner.
- **The picture comes from its own site**, without saying which page it is on
  (`referrerpolicy="no-referrer"`), like pictures in Markdown already do.

## Consequences (good, bad, and what this rules out)

- Good: nothing to pay for and nothing to clean up.
- The site of a picture sees the reader's network address. Serving pictures
  ourselves would avoid it, and would cost storage and traffic.
- Sites that need a login or refuse servers show no preview. The link stays.
- An agent reads the address as before; previews are for people.
