// Unit tests for scripts/check-migration-order.mjs (card #271) — the
// ordering half of pr-intel's migration guard: an ADDED migration must
// number strictly above the base tip's highest. The shapes follow the
// repo's real migration names (NNNN_description.sql).
import { describe, expect, it } from 'vitest';
import { evaluate, maxMigrationNumber, migrationNumber } from './check-migration-order.mjs';

describe('migrationNumber', () => {
  it('parses the leading NNNN of a migration name', () => {
    expect(migrationNumber('0127_mcp_merge_tag_references.sql')).toBe(127);
  });

  it('parses through a directory prefix', () => {
    expect(migrationNumber('supabase/migrations/0128_next_thing.sql')).toBe(128);
  });

  it('returns null for a name with no NNNN_ number', () => {
    expect(migrationNumber('no_number_here.sql')).toBeNull();
  });
});

describe('maxMigrationNumber', () => {
  it('takes the highest across the base list', () => {
    expect(
      maxMigrationNumber([
        'supabase/migrations/0125_notification_read_board_scope.sql',
        'supabase/migrations/0127_mcp_merge_tag_references.sql',
        'supabase/migrations/0126_list_delete_guard_open_cards.sql',
      ]),
    ).toBe(127);
  });

  it('is 0 for an empty base (no migrations yet — any number passes)', () => {
    expect(maxMigrationNumber([])).toBe(0);
  });

  it('ignores unparseable names instead of poisoning the max', () => {
    expect(maxMigrationNumber(['0127_ok.sql', 'stray.sql'])).toBe(127);
  });
});

describe('evaluate', () => {
  const base = [
    'supabase/migrations/0126_list_delete_guard_open_cards.sql',
    'supabase/migrations/0127_mcp_merge_tag_references.sql',
  ];

  it('passes when the added number is strictly above the base highest', () => {
    expect(evaluate(['supabase/migrations/0128_next.sql'], base)).toEqual([]);
  });

  it('fails when the added number collides with the base highest', () => {
    const added = ['supabase/migrations/0127_rebased_under_preview.sql'];
    expect(evaluate(added, base)).toHaveLength(1);
    expect(evaluate(added, base)[0]).toContain('0127_rebased_under_preview.sql');
  });

  it('fails when the added number is below the base highest', () => {
    const violations = evaluate(['supabase/migrations/0126_renumbered_old.sql'], base);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('out of order');
  });

  it('passes a PR adding no migrations trivially', () => {
    expect(evaluate([], base)).toEqual([]);
  });

  it('passes every added number when the base has none', () => {
    expect(evaluate(['supabase/migrations/0001_first.sql'], [])).toEqual([]);
  });

  it('checks each added file', () => {
    const violations = evaluate(
      ['supabase/migrations/0128_ok.sql', 'supabase/migrations/0127_bad.sql'],
      base,
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('0127_bad.sql');
  });

  it('fails two added files that reuse one number, even above the base', () => {
    const violations = evaluate(
      ['supabase/migrations/0128_first.sql', 'supabase/migrations/0128_second.sql'],
      base,
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("reuses supabase/migrations/0128_first.sql's number");
  });

  it('fails closed on an added migration with no number in the name', () => {
    const violations = evaluate(['supabase/migrations/numberless.sql'], base);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('no NNNN_ number');
  });
});
