// The typed not-found error (#230): a missing/RLS-hidden row must reach
// the browser as a safe, stable message — not the sanitized 500 the old
// bare Error produced. Mirrors the AuthRequiredError tests' shape.
import { describe, expect, it } from 'vitest';

import { isNotFound, NotFoundError, NOT_FOUND_CODE } from './not-found';

describe('NotFoundError', () => {
  it('carries the stable code and message', () => {
    const error = new NotFoundError();
    expect(error.message).toBe('Not found');
    expect(error.code).toBe(NOT_FOUND_CODE);
    expect(error.name).toBe('NotFoundError');
    expect(isNotFound(error)).toBe(true);
  });

  it('survives reconstruction as a plain object (the RPC round-trip)', () => {
    expect(isNotFound({ message: 'Not found' })).toBe(true);
    expect(isNotFound({ code: 'NOT_FOUND' })).toBe(true);
  });

  it('rejects unrelated errors', () => {
    expect(isNotFound(new Error('Message not found or no access'))).toBe(false);
    expect(isNotFound({ message: 'Internal Server Error' })).toBe(false);
    expect(isNotFound('Not found')).toBe(false);
    expect(isNotFound(null)).toBe(false);
  });
});
