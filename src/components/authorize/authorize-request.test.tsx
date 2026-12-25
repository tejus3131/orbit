import { expect, it } from 'vitest';

import { allEverythingSelection } from './authorize-request';

it('“everything” leaves nothing out, panels included', () => {
  expect(allEverythingSelection(['ws1']).account.panels).toEqual(['show', 'clicks']);
});
