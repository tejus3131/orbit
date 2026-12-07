// The single owner of the commit/PR-title grammar (card #162).
//
// CONTRIBUTING.md ("Commit and branch conventions") documents the rule;
// the commit-msg hook (commitlint.config.mjs → @commitlint/cli) enforces
// it on commits, and the pr-title CI workflow enforces it on PR titles
// (scripts/check-pr-title.mjs) — a squash merge makes the PR title the
// commit subject, so both surfaces must agree. This module is that
// agreement; change the grammar here, nowhere else.
//
// The header grammar:
//
//   type(scope)?: summary (#card)…[( #pr-number)]
//
//   - type:      one of TYPES below (the conventional set)
//   - scope:     optional, lowercase kebab: fix(auth), docs(runbooks)
//   - summary:   required, then card references at the end
//   - card refs: (#123) or (#123, #456) — one group
//   - extra ref: GitHub's squash merge appends " (#<pr-number>)" after the
//                card refs, so a second group is tolerated at the end
//
// feat and fix change the product, so they must cite a card; the meta
// types (chore/docs/ci/test/…) may stand alone — dependency bumps and
// tooling chores often have none.

export const TYPES = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];

// Types that must cite a card in the header.
export const CARD_REQUIRED = new Set(['feat', 'fix']);

const TYPE_RE = new RegExp(`^(${TYPES.join('|')})(?:\\(([a-z0-9-]+)\\))?!?: `);
// One reference group at the end: " (#123)" or " (#123, #456)".
const REF_GROUP = / \(#\d+(?:, ?#\d+)*\)/;
const REF_TAIL = /(?: \(#\d+(?:, ?#\d+)*\))+$/;

/**
 * Validate one commit header / PR title. Returns { ok, errors }.
 * @param {string} header
 */
export function validateHeader(header) {
  if (typeof header !== 'string' || !header.trim()) {
    return { ok: false, errors: ['header is empty'] };
  }

  const errors = [];
  const typeMatch = TYPE_RE.exec(header);
  if (!typeMatch) {
    errors.push(
      `header must start with "type(scope): summary" — type one of: ${TYPES.join(', ')}` +
        ` (e.g. "fix(auth): sign out ends only this session (#238)")`,
    );
    return { ok: false, errors };
  }

  const type = typeMatch[1];
  const summary = header.slice(typeMatch[0].length);
  const tail = REF_TAIL.exec(summary)?.[0] ?? '';
  const refGroups = tail.trim() ? tail.trim().split(/\)\s+\(/).length : 0;
  const text = summary.slice(0, summary.length - tail.length);

  if (!text.trim() || /^\s*\(#/.test(text)) {
    errors.push('summary is required before the card references');
  }
  if (CARD_REQUIRED.has(type) && refGroups === 0) {
    errors.push(
      `"${type}" must cite a card — end the header with " (#<card>)"` +
        ' (several cards: " (#229, #236)"; no card yet? open one first)',
    );
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Split one header into its parts: { type, scope, summary } — the summary
 * with the trailing card/PR reference groups stripped — or null when the
 * header is outside the grammar (pre-convention history, release-PR
 * subjects). The changelog draft (scripts/release.mjs) reads commit
 * subjects through this so the grammar keeps one owner.
 * @param {string} header
 */
export function parseHeader(header) {
  if (typeof header !== 'string') return null;
  const typeMatch = TYPE_RE.exec(header);
  if (!typeMatch) return null;
  const summary = header.slice(typeMatch[0].length);
  const tail = REF_TAIL.exec(summary)?.[0] ?? '';
  const text = summary.slice(0, summary.length - tail.length).trim();
  if (!text) return null;
  return { type: typeMatch[1], scope: typeMatch[2] ?? null, summary: text };
}
