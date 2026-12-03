// The error catalogue (card #120): the DB raises errcode P0001 with
// message 'ORB_<CODE>' and DETAIL = {"code","message",…} (orb_raise,
// migration 0097). These tests pin the TypeScript mirror — the parser
// of the supabase-js error shape, the wire-survival contract (only
// name and message cross a failed server function), and the rule that
// a catalogue error never shows the raw handle to a human.
import { describe, expect, it } from 'vitest';

import {
  ErrorCode,
  ERROR_CODES,
  errorCodeOf,
  isRetryableCode,
  OrbitError,
  orbitFromPostgrest,
  readOrbitError,
} from './catalogue';

describe('the fixed code set', () => {
  it('is exactly the eight catalogue codes', () => {
    expect([...ERROR_CODES]).toEqual([
      'NOT_FOUND',
      'FORBIDDEN',
      'OUT_OF_SCOPE',
      'READ_ONLY',
      'CONFLICT',
      'VALIDATION',
      'RATE_LIMITED',
      'PRECONDITION',
    ]);
  });
});

describe('OrbitError', () => {
  it('carries the handle in its name and the human text in its message', () => {
    const error = new OrbitError('READ_ONLY', 'Card: read-only — you only have VIEW access');
    expect(error.name).toBe('ORB_READ_ONLY');
    expect(error.message).toBe('Card: read-only — you only have VIEW access');
    expect(error.code).toBe('READ_ONLY');
  });

  it('keeps the DB detail for the UI', () => {
    const error = new OrbitError('NOT_FOUND', 'board not found or no access', {
      code: 'NOT_FOUND',
      message: 'board not found or no access',
      entity: 'board',
    });
    expect(error.detail?.entity).toBe('board');
  });
});

describe('orbitFromPostgrest', () => {
  it('parses the handle and the DETAIL json the way the DB raises them', () => {
    const error = orbitFromPostgrest({
      message: 'ORB_PRECONDITION',
      details:
        '{"code": "PRECONDITION", "message": "this list still holds cards — move or resolve them first", "entity": "list"}',
    });
    expect(error).toBeInstanceOf(OrbitError);
    expect(error?.code).toBe('PRECONDITION');
    expect(error?.message).toBe('this list still holds cards — move or resolve them first');
    expect(error?.detail?.entity).toBe('list');
    expect(error?.name).toBe('ORB_PRECONDITION');
  });

  it('falls back to the per-code copy when no detail traveled', () => {
    const error = orbitFromPostgrest({ message: 'ORB_RATE_LIMITED', details: null });
    expect(error?.code).toBe('RATE_LIMITED');
    expect(error?.message).not.toMatch(/ORB_/);
    expect(error?.message.length).toBeGreaterThan(0);
  });

  it('ignores detail that is not the catalogue json (message stays generic)', () => {
    const error = orbitFromPostgrest({
      message: 'ORB_NOT_FOUND',
      details: 'Key (id)=(x) is not present',
    });
    expect(error?.code).toBe('NOT_FOUND');
    expect(error?.message).toBe('Not found');
  });

  it('returns null for non-catalogue failures so they cannot masquerade as codes', () => {
    expect(
      orbitFromPostgrest({ message: 'new row violates row-level security policy' }),
    ).toBeNull();
    expect(orbitFromPostgrest({ message: 'JWT expired' })).toBeNull();
    expect(orbitFromPostgrest({ message: 'ORB_NO_SUCH_CODE' })).toBeNull();
    expect(orbitFromPostgrest({ message: null })).toBeNull();
  });
});

describe('readOrbitError (the wire and the client)', () => {
  it('reads an in-process OrbitError', () => {
    const info = readOrbitError(new OrbitError('CONFLICT', 'a tag with that name exists'));
    expect(info?.code).toBe('CONFLICT');
    expect(info?.message).toBe('a tag with that name exists');
    expect(info?.retryable).toBe(false);
  });

  it('reads the plain object a failed server function reconstructs (name + message)', () => {
    // The wire carries only name and message — the code must ride in name.
    const info = readOrbitError({ name: 'ORB_FORBIDDEN', message: 'unknown user' });
    expect(info?.code).toBe('FORBIDDEN');
    expect(info?.message).toBe('unknown user');
  });

  it('reads a raw supabase-js error: handle in message, human text in details', () => {
    const info = readOrbitError({
      message: 'ORB_OUT_OF_SCOPE',
      details:
        '{"code": "OUT_OF_SCOPE", "message": "this connection does not have that permission in this workspace"}',
      hint: null,
      code: 'P0001',
    });
    expect(info?.code).toBe('OUT_OF_SCOPE');
    // The human text, never the handle.
    expect(info?.message).toBe('this connection does not have that permission in this workspace');
  });

  it('never returns the raw handle as the message', () => {
    for (const code of ERROR_CODES as readonly ErrorCode[]) {
      const info = readOrbitError({ name: `ORB_${code}`, message: `ORB_${code}` });
      expect(info?.code).toBe(code);
      expect(info?.message).not.toMatch(/ORB_/);
    }
  });

  it('is null for non-catalogue values', () => {
    expect(readOrbitError(new Error('Something went wrong'))).toBeNull();
    expect(readOrbitError({ message: 'Internal Server Error' })).toBeNull();
    expect(readOrbitError(null)).toBeNull();
    expect(readOrbitError(undefined)).toBeNull();
    expect(readOrbitError(42)).toBeNull();
  });
});

describe('retryability', () => {
  it('only RATE_LIMITED clears on its own', () => {
    expect(isRetryableCode('RATE_LIMITED')).toBe(true);
    for (const code of ERROR_CODES as readonly ErrorCode[]) {
      if (code !== 'RATE_LIMITED') expect(isRetryableCode(code)).toBe(false);
    }
  });
});

describe('errorCodeOf', () => {
  it('pulls the code from any of the three shapes', () => {
    expect(errorCodeOf(new OrbitError('VALIDATION', 'malformed cursor'))).toBe('VALIDATION');
    expect(errorCodeOf({ name: 'ORB_READ_ONLY', message: 'view only' })).toBe('READ_ONLY');
    expect(errorCodeOf('ORB_PRECONDITION')).toBe('PRECONDITION');
    expect(errorCodeOf(new Error('nope'))).toBeNull();
  });
});
