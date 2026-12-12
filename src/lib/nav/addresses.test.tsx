import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { APP_PATH_PREFIXES, forwardAddress, isAppPath } from './addresses';

describe('old addresses', () => {
  it.each([
    ['/profile', '/home/profile'],
    ['/connection/abc', '/home/agents/abc'],
    ['/w/ws1/members', '/w/ws1/people'],
    ['/sign-in', '/auth'],
    ['/legal/terms', '/terms'],
    ['/legal/privacy', '/privacy'],
  ])('forwards %s to %s', (from, to) => {
    expect(forwardAddress(from)).toBe(to);
  });

  it('keeps the query an email link carried', () => {
    expect(forwardAddress('/w/ws1/members', '?invited=1')).toBe('/w/ws1/people?invited=1');
  });

  it('leaves current addresses alone', () => {
    for (const path of [
      '/',
      '/home',
      '/b/x',
      '/w/ws1',
      '/w/ws1/t/team1',
      '/w/ws1/tags',
      '/search',
    ]) {
      expect(forwardAddress(path)).toBeNull();
    }
  });
});

describe('which paths are the app', () => {
  it('covers the signed-in pages and nothing public', () => {
    for (const path of [
      '/home',
      '/open',
      '/home/data',
      '/b/1',
      '/w/1/b/2',
      '/w/1/people',
      '/p/1',
      '/t/1',
      '/s/x',
    ]) {
      expect(isAppPath(path)).toBe(true);
    }
    for (const path of [
      '/',
      '/auth',
      '/terms',
      '/privacy',
      '/contact',
      '/docs/mcp',
      '/invite/x',
      '/homepage',
    ]) {
      expect(isAppPath(path)).toBe(false);
    }
  });

  // The service worker cannot import; its list must not drift.
  it.each(['src/sw.ts', 'src/lib/sw-update.ts'])('%s lists the same paths', (file) => {
    const source = readFileSync(file, 'utf8');
    const list = source.match(/const APP_ROUTE_PREFIXES = \[([^\]]*)\]/)![1]!;
    expect([...list.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual([
      ...APP_PATH_PREFIXES,
    ]);
  });
});
