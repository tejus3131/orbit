import { expect, it } from 'vitest';

import { errorMessage, UPDATED_MESSAGE } from './error-message';

it('says to reload when the function is gone from the new version', () => {
  const gone = Object.assign(new Error('not part of the deployment'), { unknownFunction: true });
  expect(errorMessage(gone)).toBe(UPDATED_MESSAGE);
  expect(errorMessage(new Error('Name is taken'))).toBe('Name is taken');
});
