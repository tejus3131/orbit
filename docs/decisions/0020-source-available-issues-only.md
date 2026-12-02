# ADR-0020: Source-available licence and an issues-only contribution model

**Status:** Accepted · **Date:** 2026-12-01 · **RFC:** none (maintainer decision, card #216) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

Orbit's code is public on GitHub under the
[PolyForm Noncommercial License 1.0.0](../../LICENSE) (`package.json`
`"license": "PolyForm-Noncommercial-1.0.0"`). That licence allows
personal, research and noncommercial-organization use, but not commercial
use, so it does not meet the Open Source Definition. Calling Orbit "open
source" would be a false claim under the brand's claim discipline.

Contribution was also unclear. The branch rulesets already lock `preview`
and `main`, so outside pull requests cannot merge, and CONTRIBUTING.md
already sends outsiders to issues. But nothing said how someone who wants
to contribute code gets there, or how a company that wants to use Orbit
commercially asks.

## Decision

The maintainer decided on 2026-12-01:

1. **Keep PolyForm Noncommercial 1.0.0** as the licence. No relicensing.
2. **Describe Orbit as "source-available", never "open source".** The
   standard one-liner, used wherever the licence is summarised:

   > Orbit is source-available under the PolyForm Noncommercial License
   > 1.0.0: free for personal, research and noncommercial use; commercial
   > use needs a separate licence.

3. **Outside contributors report issues only.** Bug reports, docs
   problems, feature requests and well-researched analysis go through
   GitHub issues. Outside pull requests are not accepted.
4. **Code contributors are invited.** Anyone who wants to contribute code
   contacts the maintainer (the [`/contact`](https://orbit.tejusgupta.dev/contact)
   page or `support@orbit.tejusgupta.dev`). The maintainer may invite them
   as a collaborator; collaborators follow the normal PR workflow.
5. **Commercial use needs a separate licence**, requested through the same
   contact route.

## Consequences (good, bad, and what this rules out)

- Good: public copy is honest about the licence, and there is one clear
  route each for reporting problems, contributing code, and commercial
  licensing.
- Good: the maintainer keeps control of what merges and of commercial
  terms, which suits a solo-maintained project.
- Bad: fewer drive-by contributions; some people will not file an issue
  when they could have sent a fix. Source-available projects also get
  less community reach than open-source ones.
- Rules out: the phrase "open source" for Orbit in any doc, page, listing
  or repository description; accepting outside PRs without an invitation;
  dual-licensing or relicensing without a new ADR that supersedes this one.

## Verification

State on 2026-12-01: **done.**

- `LICENSE` is PolyForm Noncommercial 1.0.0; `package.json` declares it.
- `docs/product/brand-guidelines.md` → _Claim discipline_ requires
  "source-available" and carries the one-liner.
- `README.md` has a licence badge and a _Licence & contributing_ section
  with the one-liner.
- `CONTRIBUTING.md` → _Want to contribute code?_ names the contact route
  and what to include.
- `.github/ISSUE_TEMPLATE/config.yml` has "Become a contributor" and
  "Commercial licensing" contact links.
- `git grep -ni "open source"` finds no claim about Orbit itself: the hits
  are this ADR and the brand rule that forbids the phrase. The only
  `open-source` hit is a reference to other projects in
  `docs/research/brand-and-legal.md`.
