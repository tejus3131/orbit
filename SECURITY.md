# Security policy

## Supported versions

Orbit runs in one place, at the latest release. Security fixes go into the
next one; older versions get none.

| Version            | Supported |
| ------------------ | --------- |
| The latest release | ✅        |
| Older              | No        |

## Reporting a vulnerability

Private vulnerability reporting is enabled on this repository. Use the
**Report a vulnerability** button on the repository's **Security** tab
(https://github.com/tejus3131/orbit/security/advisories/new) — it is
private, and I am the only person who will see it.

If you can't use GitHub's private reporting, email
`support@orbit.tejusgupta.dev` (the address on the
[contact page](https://orbit.tejusgupta.dev/contact)) with "Security" in
the subject.

Please don't open a public issue for anything you believe is a security
problem. Include what you can of: the affected area (app, MCP server,
Supabase layer), steps to reproduce, and expected vs. actual behavior.

I aim to acknowledge reports within 7 days and to fix confirmed issues
as quickly as practical. Note that as a solo maintainer on free-tier
infrastructure, response times depend on my availability.

## Scope notes

- **RLS is the security gate.** Orbit treats Postgres Row Level
  Security as the only authorization boundary (see
  [`docs/architecture/overview.md`](docs/architecture/overview.md),
  [`docs/standards/security.md`](docs/standards/security.md) and
  [`docs/decisions/README.md`](docs/decisions/README.md)). Missing client-side checks are not
  vulnerabilities by themselves; a policy that allows a wrong user's
  write or read is.
- Secrets must never be committed. Publishable values (`VITE_*`,
  Supabase URL and publishable key) are configuration, not secrets — see
  [`docs/runbooks/ci-cd.md`](docs/runbooks/ci-cd.md) for the split.
- Dependency vulnerabilities are gated in CI: every pull request runs
  `pnpm audit --prod --audit-level=high`, so a PR that introduces a
  high-or-critical advisory in a production dependency fails (run
  `pnpm run audit` locally). The OSSF Scorecard runs weekly and on pushes
  to `preview` (badge in the README). GitHub's secret scanning and
  push protection are enabled.
