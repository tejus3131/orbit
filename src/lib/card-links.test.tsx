import { describe, expect, it } from 'vitest';

import { linkKey, linkLabel, liveClaim, marked } from './card-links';

// The same samples as supabase/tests/57_card_claims_links.test.sql: the two
// must agree, or a link the app calls new is refused as a double.
describe('linkKey', () => {
  it.each([
    ['https://github.com/Acme/App/pull/12/files#diff-1', 'github.com/acme/app/pull/12'],
    ['http://www.X.com:80/a/#top', 'x.com/a'],
    ['https://x.com/a?q=1', 'x.com/a?q=1'],
    ['https://x.com/#/page', 'x.com/#/page'],
    ['https://x.com', 'x.com'],
    ['javascript:alert(1)', null],
    ['https://user:pass@x.com/a', null],
    ['not a link', null],
  ])('%s', (url, key) => expect(linkKey(url)).toBe(key));
});

it('labels a link by its title, then by what it points at', () => {
  const link = (url: string, title?: string) => ({ url, key: linkKey(url)!, title });
  expect(linkLabel(link('https://github.com/acme/app/pull/12', 'The fix'))).toBe('The fix');
  expect(linkLabel(link('https://github.com/acme/app/pull/12/files'))).toBe('app#12');
  expect(linkLabel(link('https://docs.example.com/spec/'))).toBe('docs.example.com/spec');
});

it('a claim ends at its time', () => {
  const claim = { label: 'run 7', expires_at: '2026-01-01T00:10:00Z', key: 'k' };
  expect(liveClaim(claim, Date.parse('2026-01-01T00:09:59Z'))).toBe(claim);
  expect(liveClaim(claim, Date.parse('2026-01-01T00:10:00Z'))).toBeNull();
  expect(liveClaim(null, 0)).toBeNull();
});

describe('marked', () => {
  const claim = { label: 'run 7', expires_at: '2030-01-01T00:00:00Z', key: 'k' };
  const link = { url: 'https://x.com/a', key: 'x.com/a' };
  it('adds a link once, and removes it by any of its addresses', () => {
    const one = marked({ links: undefined, claim }, { link: { url: link.url } });
    expect(one).toEqual({ links: [link], claim });
    expect(marked(one, { link: { url: 'http://x.com/a/' } }).links).toEqual([link]);
    expect(marked(one, { unlink: 'http://x.com/a/' }).links).toEqual([]);
  });
  it('a release ends the claim and keeps the links', () => {
    expect(marked({ links: [link], claim }, { release: true })).toEqual({
      links: [link],
      claim: null,
    });
  });
});
