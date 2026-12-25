import { expect, it } from 'vitest';

import { allEverythingSelection } from './authorize-request';

it('“everything” shows panels but does not vouch for who clicks in them', () => {
  expect(allEverythingSelection(['ws1']).account.panels).toEqual(['show']);
});
