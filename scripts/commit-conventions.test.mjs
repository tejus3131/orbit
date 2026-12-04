// Grammar tests for scripts/commit-conventions.mjs (card #162). The
// accepted list is dominated by real subjects from origin/preview: the
// rule must keep accepting the history it inherits, including the
// trailing squash number ("(#222) (#172)") GitHub appends on merge.
import { describe, expect, it } from 'vitest';
import { parseHeader, validateHeader } from './commit-conventions.mjs';

const ACCEPTED = [
  // Real history — card ref, then the squash merge's PR number.
  'fix(invites): bind invites to the invited email and expire them (#222) (#172)',
  // Several cards in one group.
  'fix(app): one <main> per page and a viewport-sized board (#229, #236) (#160)',
  // Scope is optional.
  'feat: offline UX — banner, watermark, pending badges, install affordance (#94)',
  'docs: correct the owner email (#95) (#156)',
  'ci: make pnpm preflight run exactly the CI quality gate (#153) (#112)',
  'test(perf): say what data the perf account is missing (#125) (#166)',
  'feat(auth): Google + GitHub sign-in, passkey clarity, magic-link hardening (#104)',
  // Meta types: card optional — one ref, or none at all (Dependabot titles).
  'chore(deps): bump the minor-and-patch group across 1 directory with 19 updates (#147)',
  'chore(deps): bump actions/checkout from 6.1.0 to 7.0.1',
  'chore: ignore all env files and credential files (#98)',
  'refactor(design): rename the --fd-* token prefix to --orb-* (#100)',
  'docs(runbooks): verify dev-setup and posthog against code (#226) (#155)',
];

const REJECTED = [
  // feat/fix without a card reference.
  ['feat(auth): sign out ends only this session', /must cite a card/],
  ['fix: sign out ends only this session', /must cite a card/],
  // Card reference must be trailing, not mid-summary.
  ['feat(auth): the (#238) sign-out fix', /must cite a card/],
  // Reference group malformed (unclosed parenthesis).
  ['fix(auth): sign out ends only this session (#238', /must cite a card/],
  // A reference alone is not a summary.
  ['fix(auth): (#238)', /summary is required/],
  // Not a conventional type (real pre-convention history).
  ['PostHog cookieless: cookieless_mode always (#97)', /type\(scope\): summary/],
  ['Full rebrand purge: every flowdeck identifier becomes orbit (#96)', /type\(scope\): summary/],
  // Empty scope, unknown type, empty header.
  ['fix(): sign out ends only this session (#238)', /type\(scope\): summary/],
  ['release: ship preview to production (2026-12-04)', /type\(scope\): summary/],
  ['', /empty/],
];

describe('validateHeader', () => {
  it('accepts the conventions already used on preview', () => {
    for (const header of ACCEPTED) {
      const result = validateHeader(header);
      expect(result.errors, header).toEqual([]);
      expect(result.ok, header).toBe(true);
    }
  });

  it('rejects headers that break the grammar', () => {
    for (const [header, error] of REJECTED) {
      const result = validateHeader(header);
      expect(result.ok, header).toBe(false);
      expect(result.errors.join(' '), header).toMatch(error);
    }
  });
});

describe('parseHeader', () => {
  it('splits type, scope and the summary without reference tails', () => {
    // Card ref + the squash merge's PR number — both stripped from the
    // summary the changelog draft shows people.
    expect(
      parseHeader('fix(invites): bind invites to the invited email and expire them (#222) (#172)'),
    ).toEqual({
      type: 'fix',
      scope: 'invites',
      summary: 'bind invites to the invited email and expire them',
    });
    // No scope; several cards in one group.
    expect(
      parseHeader('feat: offline UX — banner, watermark, pending badges, install affordance (#94)'),
    ).toEqual({
      type: 'feat',
      scope: null,
      summary: 'offline UX — banner, watermark, pending badges, install affordance',
    });
    // No references at all (meta types may stand alone).
    expect(parseHeader('chore(deps): bump actions/checkout from 6.1.0 to 7.0.1')).toEqual({
      type: 'chore',
      scope: 'deps',
      summary: 'bump actions/checkout from 6.1.0 to 7.0.1',
    });
  });

  it('returns null outside the grammar — never a mangled summary', () => {
    expect(parseHeader('release: ship preview to production (2026-12-04)')).toBeNull();
    expect(parseHeader('PostHog cookieless: cookieless_mode always (#97)')).toBeNull();
    expect(parseHeader('fix(): sign out ends only this session (#238)')).toBeNull();
    expect(parseHeader('')).toBeNull();
  });
});
