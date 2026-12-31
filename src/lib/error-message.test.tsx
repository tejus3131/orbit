import { expect, it } from 'vitest';

import { errorMessage, UPDATED_MESSAGE } from './error-message';

it('says to reload when the function is gone from the new version', () => {
  const gone = Object.assign(new Error('not part of the deployment'), { unknownFunction: true });
  expect(errorMessage(gone)).toBe(UPDATED_MESSAGE);
  expect(errorMessage(new Error('Name is taken'))).toBe('Name is taken');
});

it('a bare status number is not a reason', () => {
  const bare = new Error('Server function call failed with status 500');
  expect(errorMessage(bare, 'Could not rename')).toBe('Could not rename');
});
