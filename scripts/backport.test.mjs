import { describe, expect, it } from 'vitest';
import { referencedPrNumber, strandedPatches } from './backport.mjs';

describe('strandedPatches — git cherry output', () => {
  it('keeps only + (stranded) patches and drops - (already in preview)', () => {
    const out = [
      '+ 1941c51 abc123 fix the thing',
      '- 488b210 def456 already there',
      '+ 508d2b6 789abc second stranded patch',
      '',
    ].join('\n');
    expect(strandedPatches(out)).toEqual(['1941c51', '508d2b6']);
  });
  it('empty output is empty', () => {
    expect(strandedPatches('')).toEqual([]);
  });
});

describe('referencedPrNumber — issue idempotency matcher', () => {
  it('finds the first #N in a backport issue title+body', () => {
    expect(referencedPrNumber('backport #347: open the PR from `backport/347`')).toBe(347);
    expect(
      referencedPrNumber('nothing here; source PR: https://github.com/x/y/pull/349 #349'),
    ).toBe(349);
  });
  it('returns null when no reference exists', () => {
    expect(referencedPrNumber('a plain issue body')).toBe(null);
    expect(referencedPrNumber(undefined)).toBe(null);
  });
});
