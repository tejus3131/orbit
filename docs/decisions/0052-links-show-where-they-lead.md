# ADR-0052: A web link shows where it leads, and a Worker of its own reads the page

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

A web address in a message said nothing about what was behind it. Pages describe
themselves for this purpose (Open Graph: a title and a line), but a browser may
not read another site's page. So a server has to, and a server that opens any
address it is given can be turned against private networks, against the site
itself, or be kept busy by a page made to be slow.

Orbit's own Worker holds the database's secret key and draws every page in 10 ms
of computing time. It is the wrong place for this.

## Decision

- **A second, small Worker reads the pages**: `orbit-links`, and
  `orbit-links-preview` for preview (`workers/links/`). Two, so that a change
  reaches production only with a release.
- **It holds nothing.** No secret, no database address, no binding. It has no
  public address, and its `fetch` handler, which Cloudflare requires, answers 404
  without looking at the request. Only Orbit can call its one method,
  `read(address)`, through a service binding.
- **Public addresses only.** `http` or `https`, the usual port, a name with a
  dot. No numbers, local names or passwords, and nothing under our own domain.
  Every step of a redirect is checked again.
- **Names that lead to a private address are refused by Cloudflare**, for every
  deployed Worker, with status 530 ([Outbound `fetch()` IP
  protections](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections)).
  The name alone cannot show it, and a local run does not have this protection.
- **Small and short.** 512 KiB, five seconds, four steps, only HTML. The page is
  read once from start to end, so its size is the only thing that costs time.
- **At most two previews under a message or comment**, for its first two web
  addresses. Not for code, pictures, Orbit's own pages, or videos that already
  play in the message. A web link on a card or in a description shows the same on
  hover.
- **Limits are counted in the database** (`0180`), because a Worker runs in many
  copies: 60 pages a minute and 1,000 a day for a person, 5,000 a day for
  everybody. When they cannot be counted, no page is opened.
- **Nothing about a page is stored in the database.** Cloudflare keeps an answer
  for a day, the reader's device for a week. A page that did not answer is tried
  again sooner.
- **Text stays text.** A site, a title and a line leave the Worker, as plain
  words with a longest length. No picture: its site would see the network
  address of everybody who reads the message.
- **The log says what happened, never the address.** It may come from a private
  conversation.
- **It is deployed first**, before migrations. When that fails, nothing else has
  changed.

## Consequences (good, bad, and what this rules out)

- Good: a page that tricks or breaks the reader finds nothing there, and Orbit
  shows the plain link.
- Good: free. Cloudflare takes no request fee for a call between Workers.
- Not stated by Cloudflare: whether such a call counts towards the free plan's
  100,000 requests a day, and whether both Workers share the 10 ms.
- One more thing to deploy, and an order to keep: the reader before Orbit when
  it is added, Orbit before the reader if it is ever removed.
- Every new preview is also one request to Orbit, as any other question of the
  page is. The limits above do not lower that; the answers kept on the device do.
- An agent reads the address as before; previews are for people.
- Sites that need a login or refuse servers show no preview.
- A list of known sites was the other choice. It covers few sites and needs care
  for ever.

## Verification

`src/server/link-preview.test.ts` holds what Orbit asks, counts and keeps.
`workers/links/*.test.ts` hold the addresses, steps, sizes, slow pages and the
settings above. `pnpm check:worker-boot` starts the real Worker next to a caller.

Cloudflare's refusal of private addresses can only be seen on Cloudflare. The
maintainer checked it on preview on 2027-01-01, after #532: a public page showed its
preview, and names that lead to 127.0.0.1, 10.0.0.1 and 169.254.169.254
(`<address>.nip.io`) stayed plain links, with `status-530` in the Worker's log.
Repeat it when the way the Worker opens pages changes.
