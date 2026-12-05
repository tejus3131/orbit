// The generator's pure logic (card #158 item 3): the next free number
// and the provenance header around a verbatim body. The CLI half (file
// IO, refusals) is a thin wrapper — the workflow doc owns its behavior.
import { describe, expect, it } from 'vitest';

import { buildMigration, nextMigrationNumber } from './gen-migration.mjs';

describe('nextMigrationNumber', () => {
  it('is 1 with no migrations', () => {
    expect(nextMigrationNumber([])).toBe(1);
  });

  it('is max existing + 1, ignoring non-numbered files', () => {
    expect(
      nextMigrationNumber(['0001_init.sql', '0123_mcp_mark_notification_scope.sql', 'notes.md']),
    ).toBe(124);
  });
});

describe('buildMigration', () => {
  const body = buildMigration('select 1;\n', {
    number: 124,
    slug: 'account_export_lists',
    schemaPath: 'supabase/schemas/functions/account_export_lists.sql',
  });

  it('carries the zero-padded number and slug in its header', () => {
    expect(body.startsWith('-- 0124_account_export_lists.sql — ')).toBe(true);
  });

  it('names the source of truth and the regenerate command', () => {
    expect(body).toContain('supabase/schemas/functions/account_export_lists.sql');
    expect(body).toContain('node scripts/gen-migration.mjs');
  });

  it('keeps the declarative body verbatim', () => {
    expect(body.endsWith('select 1;\n')).toBe(true);
  });
});
