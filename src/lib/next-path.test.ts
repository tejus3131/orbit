// The return-path validator's contract: same-origin PATHS only. Every
// open-redirect shape (protocol-relative, absolute URL, scheme, encoded
// backslash, control characters) collapses to null; ordinary app paths
// (including ones with query strings and hashes) survive intact.
import { describe, expect, it } from 'vitest';

import { safeNext } from './next-path';

describe('safeNext', () => {
  it('accepts ordinary same-origin paths', () => {
    expect(safeNext('/')).toBe('/');
    expect(safeNext('/b/abc123')).toBe('/b/abc123');
    expect(safeNext('/invite/tok_1')).toBe('/invite/tok_1');
    expect(safeNext('/w/1?tab=boards#lists')).toBe('/w/1?tab=boards#lists');
  });

  it('trims surrounding whitespace', () => {
    expect(safeNext('  /b/1  ')).toBe('/b/1');
  });

  it('rejects protocol-relative hosts', () => {
    expect(safeNext('//evil.test')).toBeNull();
    expect(safeNext('//evil.test/path')).toBeNull();
  });

  it('rejects absolute URLs and other schemes', () => {
    expect(safeNext('https://evil.test')).toBeNull();
    expect(safeNext('http://evil.test/path')).toBeNull();
    expect(safeNext('javascript:alert(1)')).toBeNull();
    expect(safeNext('data:text/html,x')).toBeNull();
    expect(safeNext('mailto:a@b.c')).toBeNull();
  });

  it('rejects backslash tricks that some servers normalize to slashes', () => {
    expect(safeNext('/\\evil.test')).toBeNull();
    expect(safeNext('/b/1\\..\\..')).toBeNull();
  });

  it('rejects control characters inside the path (trailing whitespace is trimmed)', () => {
    expect(safeNext('/b/1\r\nSet-Cookie: x=1')).toBeNull();
    expect(safeNext('/b/\t1')).toBeNull();
  });

  it('rejects non-strings, empties, and oversized values', () => {
    expect(safeNext(null)).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext(42)).toBeNull();
    expect(safeNext('')).toBeNull();
    expect(safeNext('   ')).toBeNull();
    expect(safeNext(`/${'a'.repeat(600)}`)).toBeNull();
  });

  it('rejects values that do not start with a slash', () => {
    expect(safeNext('b/1')).toBeNull();
    expect(safeNext('./b/1')).toBeNull();
  });
});
