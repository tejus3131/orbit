import { describe, expect, it } from 'vitest';

import { blockedEmail, malformedEmail, parseEmails } from './InviteDialog';
import { lapses } from './PendingInvites';

describe('invite input', () => {
  it('splits, lowercases and de-duplicates addresses', () => {
    expect(parseEmails(' A@x.dev, b@x.dev;\na@x.dev  ')).toEqual(['a@x.dev', 'b@x.dev']);
    expect(parseEmails('  ')).toEqual([]);
  });

  it('names the first address outside the allowlist', () => {
    expect(blockedEmail(['a@x.dev', 'b@y.dev'], ['x.dev'])).toBe('b@y.dev');
    expect(blockedEmail(['b@y.dev'], [])).toBeUndefined();
  });

  it('says when an invite lapses', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(lapses('2026-12-08T00:00:00Z', now)).toBe('expires in 7 days');
    expect(lapses('2026-12-01T12:00:00Z', now)).toBe('expires tomorrow');
    expect(lapses('2026-11-30T00:00:00Z', now)).toBe('Expired');
  });
});

it('finds an entry that is not an address before anything is sent', () => {
  expect(malformedEmail(['a@example.com', 'bo'])).toBe('bo');
  expect(malformedEmail(['a@example.com'])).toBeUndefined();
});
