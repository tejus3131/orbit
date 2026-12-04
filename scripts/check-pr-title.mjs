// CI check for the PR title — run by .github/workflows/pr-title.yml.
// Squash merges make the PR title the commit subject on preview, so the
// title follows the same grammar the commit-msg hook enforces; the
// grammar lives in scripts/commit-conventions.mjs and is documented in
// CONTRIBUTING.md ("Commit and branch conventions").
//
// Exempt — their titles are not card work (checked before the grammar):
//   - dependabot[bot] PRs: dependency bumps have no card by design
//   - the protected-branch plumbing PRs: the release PR (preview → main)
//     and the history-absorption PR (main → preview) — maintainer merge
//     commits between the protected branches (docs/runbooks/ci-cd.md →
//     Merge methods), titled by the prod-release routine, not by the
//     commit grammar.
//
// Inputs arrive as env vars (the workflow passes event context only —
// no secrets, ADR-15); nothing is read from the git history here.

import { validateHeader } from './commit-conventions.mjs';

const title = (process.env.PR_TITLE ?? '').trim();
const author = process.env.PR_AUTHOR ?? '';
const base = process.env.PR_BASE_REF ?? '';
const head = process.env.PR_HEAD_REF ?? '';

if (author === 'dependabot[bot]') {
  console.log(`pr-title: exempt — author ${author} (dependency bumps carry no card)`);
  process.exit(0);
}

if ((base === 'main' && head === 'preview') || (base === 'preview' && head === 'main')) {
  console.log(`pr-title: exempt — protected-branch plumbing PR (${head} → ${base})`);
  process.exit(0);
}

const result = validateHeader(title);
if (!result.ok) {
  console.error(`pr-title: the PR title does not follow the commit conventions.`);
  console.error(`  title: "${title}"`);
  for (const error of result.errors) {
    console.error(`  - ${error}`);
  }
  console.error(
    'See CONTRIBUTING.md → "Commit and branch conventions" — the PR title becomes the squash commit subject.',
  );
  process.exit(1);
}

console.log(`pr-title: ok — "${title}"`);
