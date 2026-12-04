// Unit tests for scripts/schema-diff.mjs (card #158) — the hunk-aware
// truncation that keeps the schema-diff comment under GitHub's body
// limit. The stack orchestration itself (reset, dump, diff) is
// integration-tested against the real local stack; here only the pure
// rendering rules are pinned.
import { describe, expect, it } from 'vitest';
import { truncateDiff } from './schema-diff.mjs';

// A realistic two-hunk pg_dump diff, with the `---`/`+++` file headers
// that precede the first @@ line.
const TWO_HUNKS = [
  '--- base (3b3cde9)', // header line: precedes the first hunk
  '+++ head',
  '@@ -120,7 +120,9 @@',
  ' CREATE TABLE public.cards (',
  '     id uuid NOT NULL,',
  '-    due_date date,',
  '+    due_date date,',
  '+    completed_at timestamptz,',
  '     title text,',
  '     board_id uuid',
  ' );',
  '@@ -840,6 +842,7 @@',
  ' ',
  ' ',
  '+CREATE POLICY cards_member_select ON public.cards',
  '+    FOR SELECT TO authenticated',
  '+    USING (true);',
  ' ',
].join('\n');

describe('truncateDiff', () => {
  it('keeps everything when the diff fits the budget', () => {
    const { body, truncated, dropped } = truncateDiff(TWO_HUNKS, 10_000);
    expect(truncated).toBe(false);
    expect(dropped).toBe(0);
    expect(body).toBe(TWO_HUNKS);
  });

  it('drops whole hunks, never half of one', () => {
    // A budget that fits the file header + the first hunk (lines 1–11),
    // but not the second — whole hunks only.
    const throughFirstHunk = TWO_HUNKS.split('\n').slice(0, 11).join('\n');
    const { body, truncated, dropped } = truncateDiff(TWO_HUNKS, throughFirstHunk.length + 5);
    expect(truncated).toBe(true);
    expect(dropped).toBe(1);
    expect(body).toBe(throughFirstHunk);
    // The second hunk's policy lines never appear half-cut.
    expect(body).not.toContain('cards_member_select');
  });

  it('never returns more than the budget', () => {
    const { body } = truncateDiff(TWO_HUNKS, 60);
    expect(body.length).toBeLessThanOrEqual(60);
  });

  it('treats an empty diff as empty', () => {
    expect(truncateDiff('', 1000)).toEqual({ body: '', truncated: false, dropped: 0 });
  });
});
