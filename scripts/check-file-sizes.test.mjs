// Unit tests for scripts/check-file-sizes.mjs (card #137): the
// ratchet's three failure modes and the passes around them. The cases
// mirror the repo's real shapes — bracketed route paths, files at the
// boundary, entries for moved files.
import { describe, expect, it } from 'vitest';
import { evaluate, inScope, limitOf } from './check-file-sizes.mjs';

const ALLOW = { 'src/lib/big.ts': { lines: 1100, why: 'test double' } };

describe('scope and limits', () => {
  it('routes answer to 300, everything else to 1,000', () => {
    expect(limitOf('src/routes/index.tsx')).toBe(300);
    expect(limitOf('src/routes/w/[workspaceId]/members.tsx')).toBe(300);
    expect(limitOf('src/lib/sync/engine.ts')).toBe(1000);
    expect(limitOf('supabase/functions/mcp/http.ts')).toBe(1000);
  });

  it('scans src and the functions, skipping tests and generated files', () => {
    expect(inScope('src/lib/sync.ts')).toBe(true);
    expect(inScope('supabase/functions/mcp/tools.ts')).toBe(true);
    expect(inScope('src/lib/sync.test.tsx')).toBe(false);
    expect(inScope('e2e/auth.setup.ts')).toBe(false);
    expect(inScope('e2e/j9.spec.ts')).toBe(false);
    expect(inScope('src/types/database.generated.ts')).toBe(false);
    expect(inScope('docs/architecture/overview.md')).toBe(false);
    expect(inScope('scripts/check-docs.mjs')).toBe(false);
  });
});

describe('evaluate — the ratchet', () => {
  it('passes when every over-limit file sits at or under its entry', () => {
    expect(evaluate({ 'src/lib/big.ts': 1100 }, ALLOW)).toEqual([]);
    expect(evaluate({ 'src/lib/big.ts': 1001 }, ALLOW)).toEqual([]); // shrank, still over
    expect(evaluate({ 'src/lib/big.ts': 999, 'src/routes/ok.tsx': 300 }, ALLOW)).toHaveLength(1);
  });

  it('fails a new offender that is not allow-listed', () => {
    const errors = evaluate({ 'src/lib/new-giant.ts': 1200 }, {});
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('src/lib/new-giant.ts');
    expect(errors[0]).toContain('not allow-listed');
  });

  it('fails a listed file that grew', () => {
    const errors = evaluate({ 'src/lib/big.ts': 1101 }, ALLOW);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('grew from 1100 to 1101');
  });

  it('fails a listed file that dropped under its limit, with the shrink hint', () => {
    const errors = evaluate({ 'src/lib/big.ts': 850 }, ALLOW);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('fixed');
    expect(errors[0]).toContain('remove its entry');
  });

  it('fails an entry whose file is no longer scanned', () => {
    const errors = evaluate({}, ALLOW);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('no longer scanned');
  });

  it('a route over 300 needs an entry even when under 1,000', () => {
    expect(evaluate({ 'src/routes/heavy.tsx': 400 }, {})).toHaveLength(1);
    expect(
      evaluate(
        { 'src/routes/heavy.tsx': 400 },
        { 'src/routes/heavy.tsx': { lines: 400, why: 'x' } },
      ),
    ).toEqual([]);
    // and cannot grow within its entry
    expect(
      evaluate(
        { 'src/routes/heavy.tsx': 401 },
        { 'src/routes/heavy.tsx': { lines: 400, why: 'x' } },
      ),
    ).toHaveLength(1);
  });
});
