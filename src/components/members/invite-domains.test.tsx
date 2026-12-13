import { expect, it } from 'vitest';

import { cleanDomain } from './invite-domains';

it('cleans a domain the way the server does', () => {
  expect(cleanDomain(' @Example.COM ')).toBe('example.com');
  expect(cleanDomain('example')).toBeNull();
  expect(cleanDomain('a@example.com')).toBeNull();
  expect(cleanDomain('-bad.com')).toBeNull();
});
