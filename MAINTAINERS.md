# Maintainers

**Type:** Process  
**Status:** Active  
**Owner:** Tejus Gupta  
**Created:** 2026-12-01  
**Review trigger:** a maintainer or collaborator joins or leaves, or the triage policy changes  
**Purpose:** Who maintains Orbit, how decisions are made, how collaborators are invited, how issues are triaged, and what response to expect.

## Maintainers

| Name        | GitHub                                     | Areas                        |
| ----------- | ------------------------------------------ | ---------------------------- |
| Tejus Gupta | [@tejus3131](https://github.com/tejus3131) | Everything (sole maintainer) |

`.github/CODEOWNERS` assigns every path to the maintainer. Per-path owners
are added only when a second maintainer takes an area.

## How decisions are made

- **The Orbit board is the roadmap.** What gets built, in what order, and
  whether it's done lives on the Orbit board's cards, not in a roadmap doc.
  [`docs/process/README.md`](docs/process/README.md) is its operating manual.
- **RFC → ADR.** Anything large (L/XL), cross-layer, a new table, a new
  realtime topic or a new MCP capability class gets an RFC first
  ([template](docs/process/templates/rfc.md)). The decision it reaches is
  recorded as an ADR in [`docs/decisions/`](docs/decisions/), indexed in
  [`docs/decisions/README.md`](docs/decisions/README.md). Accepted ADRs are locked: changing one
  takes a new ADR that supersedes it.
- The maintainer makes the final call. Collaborators propose through
  cards, RFCs and PRs.

## Becoming a collaborator

Orbit is source-available and takes outside contributions as issues only
([ADR-0020](docs/decisions/0020-source-available-issues-only.md)). The path
to contributing code:

1. Take part through issues: clear reproductions, root-cause analysis,
   proposals that fit the architecture.
2. Contact the maintainer through the
   [contact page](https://orbit.tejusgupta.dev/contact); what to include
   is in [CONTRIBUTING → Want to contribute code?](CONTRIBUTING.md#want-to-contribute-code).
3. The maintainer may invite you as a GitHub collaborator. From then on
   you work from Ready cards and follow the PR workflow in
   [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md).

Collaborator access can be withdrawn at any time, for example after long
inactivity or a Code of Conduct breach.

## Response expectations

Orbit is solo-maintained, so these are targets, not guarantees.

| What                                   | Target                                |
| -------------------------------------- | ------------------------------------- |
| First response on a new issue          | within 7 days                         |
| Security report (see `SECURITY.md`)    | acknowledged within 7 days            |
| Collaborator PR review                 | within 7 days of the PR leaving draft |
| Contributor or commercial-licence mail | within 14 days                        |

## Issue triage policy

Every new issue gets a first response within the target above. Triage
means applying labels from each group below and, when accepted, linking
it to the board.

### Labels

Labels are defined in [`.github/labels.json`](.github/labels.json) and
created with `node scripts/sync-labels.mjs` (needs an authenticated `gh`
with write access; it only creates or updates, never deletes).

- **`type:*`** (exactly one): `type:bug`, `type:feature`, `type:docs`,
  `type:question`, `type:chore`. The issue forms apply one automatically.
- **`area:*`** (one or two), mirroring the Orbit board's area tags:
  `area:docs`, `area:process`, `area:safety`, `area:auth`,
  `area:agent-harness`, `area:performance`, `area:offline`, `area:errors`,
  `area:ci-cd`, `area:testing`, `area:data`, `area:design-system`,
  `area:ui`, `area:seo`, `area:content`, `area:sprints`,
  `area:observability`, `area:brand-legal`, `area:pwa`, `area:dx`.
- **`status:*`** (exactly one, once triaged):
  - `status:needs-info`: waiting on the reporter. Closed after 30 days
    without a reply; reopen by answering.
  - `status:accepted`: valid and wanted; becomes a board card.
  - `status:wontfix`: valid but out of scope or contrary to an ADR; the
    closing comment says why.
  - `status:duplicate`: closed with a link to the original.

The bot-owned PR labels from `pr-intel` (`migration`, `mcp`, `server`,
`client`, `docs`, `infra`, `sync-engine`, `cache`, `fold`, `e2e`,
`misc`) are separate and only go on pull requests. Their colors and
descriptions are defined in the same `labels.json` (#279): the sync
script owns what a label looks like, `pr-intel` owns when one is
applied — the labeler's `setLabels` replace keeps them out of issue
triage by construction.

### Accepted issues become cards

When an issue is accepted:

1. Create a card on the Orbit board in the right phase list, shaped with
   the card template (`docs/process/templates/card.md`), with the issue
   URL under _Evidence_.
2. Comment on the issue with the card number (`Tracked as Orbit card #N`)
   and apply `status:accepted`.
3. The PR that delivers the card closes the issue (`Closes #<issue>`), so
   issue, card and PR link both ways.

Security reports never go through public triage; they follow
[`SECURITY.md`](SECURITY.md).
