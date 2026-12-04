// The automated accessibility gate (card #163): axe-core over a page as
// the journeys leave it, failing on serious and critical violations.
// Tolerated violations live in the allow-list below — one axe rule on
// one swept page, each with a one-line reason. The list may only
// shrink: an entry whose violation no longer fires is STALE and fails
// the sweep (delete it together with the fix that removed the
// violation), and a new failure is fixed or listed on the record —
// never waved through by disabling a rule.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** A violation known, tolerated for now, and owed a fix: `rule` is the
 *  axe rule id, `page` the route key the sweep uses (the `key` column in
 *  `e2e/j11-a11y-axe.spec.ts`). */
export type A11yAllowEntry = { rule: string; page: string; reason: string };

/** The one systemic color-contrast debt (#163's sweep found it on nearly
 *  every page): secondary text at neutral-400 and small badge/eyebrow
 *  pairs sit at ≈2.4–4.4:1, under WCAG AA's 4.5:1. It is a design-token
 *  pass (docs/standards/design-system.md), not a per-page patch — each
 *  entry here dies with that pass. The rule also false-positives on
 *  Tailwind 4 oklch pairs (white-on-indigo buttons read as dark-on-
 *  indigo), which no code change fixes. */
const CONTRAST_DEBT =
  'systemic low-contrast secondary text (≈2.4:1, neutral-400) + oklch button pairs axe misreads — dies with the design-token contrast pass';

export const A11Y_ALLOWLIST: readonly A11yAllowEntry[] = [
  { rule: 'color-contrast', page: '/', reason: CONTRAST_DEBT },
  {
    rule: 'color-contrast',
    page: '/b/:boardId',
    reason: CONTRAST_DEBT,
  },
  // Only CI reaches this page: it needs the MCP edge function serving.
  { rule: 'color-contrast', page: '/connection/:tokenId', reason: CONTRAST_DEBT },
  { rule: 'color-contrast', page: '/contact', reason: CONTRAST_DEBT },
  { rule: 'color-contrast', page: '/docs/mcp', reason: CONTRAST_DEBT },
  {
    rule: 'color-contrast',
    page: '/legal/privacy',
    reason: CONTRAST_DEBT,
  },
  { rule: 'color-contrast', page: '/legal/terms', reason: CONTRAST_DEBT },
  {
    rule: 'color-contrast',
    page: '/mcp/authorize',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/no-such-route',
    reason:
      'the decorative aria-hidden "404" code label (text-orb-text-3, 3.5:1) — a screen reader never meets it; not worth a token change',
  },
  { rule: 'color-contrast', page: '/profile', reason: CONTRAST_DEBT },
  {
    rule: 'color-contrast',
    page: '/search',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/sign-in',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/u/:userId',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/w/:workspaceId/members',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/w/:workspaceId/t/:teamId',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/w/:workspaceId/tags',
    reason: CONTRAST_DEBT,
  },
  {
    rule: 'color-contrast',
    page: '/w/:workspaceId/tags/:tagId',
    reason: CONTRAST_DEBT,
  },
];

/** The impact levels that fail the gate. axe's moderate/minor findings
 *  are real but triaged in review; serious and critical are the ones
 *  that stop a screen-reader or keyboard user. */
const BLOCKING = new Set(['serious', 'critical']);

type AxeViolation = Awaited<ReturnType<AxeBuilder['analyze']>>['violations'][number];

const describe = (v: AxeViolation): string =>
  [
    `${v.id} (${v.impact}) — ${v.help} — ${v.helpUrl}`,
    ...v.nodes.slice(0, 3).map((n) => `    ${n.target.join(' ')}`),
  ].join('\n');

/** Run axe over the page and fail on serious/critical violations that
 *  are not allow-listed for this route key. Call it once the page shows
 *  its real content, not its loading shell (the sweep's per-page
 *  readiness waits), and without animations or toasts in flight. */
export async function expectPageAccessible(page: Page, routeKey: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const blocking = violations.filter((v) => v.impact && BLOCKING.has(v.impact));
  const listed = (v: AxeViolation) =>
    A11Y_ALLOWLIST.some((a) => a.rule === v.id && a.page === routeKey);
  const failures = blocking.filter((v) => !listed(v));
  expect(
    failures,
    `axe: serious/critical violations on ${routeKey} — fix them, or list rule + page + reason in e2e/support/a11y.ts's allow-list:\n${failures.map(describe).join('\n')}`,
  ).toEqual([]);
  // The list only shrinks: an entry whose violation stopped firing is
  // stale and must be deleted, not kept "just in case" — a kept entry
  // hides the next violation of the same rule on the same page.
  const stale = A11Y_ALLOWLIST.filter(
    (a) => a.page === routeKey && !blocking.some((v) => v.id === a.rule),
  );
  expect(
    stale,
    `axe: stale allow-list entries on ${routeKey} — the violation no longer fires; delete the entry:\n${stale.map((a) => `${a.rule} — ${a.reason}`).join('\n')}`,
  ).toEqual([]);
}
