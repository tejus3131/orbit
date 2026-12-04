// The catalogue → status-page bridge (card #119): a thrown code picks
// the branded page, or nothing — op-level failures (VALIDATION,
// PRECONDITION, …) surface inside a working page and must never be
// promoted to a full-page state that pretends the app failed.
import { describe, expect, it } from 'vitest';

import { AuthRequiredError } from '../auth-required';
import { OrbitError, ERROR_CODES } from './catalogue';
import { VARIANT_HTTP_STATUS, statusVariantForCause, statusVariantForCode } from './status-variant';

describe('statusVariantForCode — the catalogue mapping', () => {
  it('maps the three page-level codes', () => {
    expect(statusVariantForCode('NOT_FOUND')).toBe('404');
    expect(statusVariantForCode('FORBIDDEN')).toBe('403');
    expect(statusVariantForCode('RATE_LIMITED')).toBe('429');
  });

  it('leaves the op-level codes to inline handling (null)', () => {
    for (const code of [
      'OUT_OF_SCOPE',
      'READ_ONLY',
      'CONFLICT',
      'VALIDATION',
      'PRECONDITION',
    ] as const) {
      expect(statusVariantForCode(code)).toBeNull();
    }
  });

  it('covers the whole fixed code set one way or the other (no code falls through a gap)', () => {
    for (const code of ERROR_CODES) {
      const variant = statusVariantForCode(code);
      expect(variant === null || typeof variant === 'string').toBe(true);
    }
  });
});

describe('statusVariantForCause — any thrown value', () => {
  it('reads the no-session failure (#105) as 401', () => {
    expect(statusVariantForCause(new AuthRequiredError())).toBe('401');
  });

  it('reads an in-process OrbitError by its code', () => {
    expect(statusVariantForCause(new OrbitError('NOT_FOUND', 'gone'))).toBe('404');
    expect(statusVariantForCause(new OrbitError('FORBIDDEN', 'no'))).toBe('403');
  });

  it('reads the wire shape — only name and message survive a server fn', () => {
    expect(statusVariantForCause({ name: 'ORB_RATE_LIMITED', message: 'Too many' })).toBe('429');
  });

  // This file runs as the server: "offline" is a browser verdict (the
  // client-side mapping is covered in network.test.tsx).
  it('never calls a server-side fetch failure offline', () => {
    expect(statusVariantForCause(new TypeError('Failed to fetch'))).toBeNull();
  });

  it('returns null for anything that is not a catalogue failure', () => {
    expect(statusVariantForCause(new Error('boom'))).toBeNull();
    expect(statusVariantForCause(null)).toBeNull();
    expect(statusVariantForCause('ORB_NOT_FOUND but not quite — not a bare handle')).toBeNull();
  });
});

describe('VARIANT_HTTP_STATUS — the SSR status each page carries', () => {
  it('matches the variant number', () => {
    expect(VARIANT_HTTP_STATUS['401']).toBe(401);
    expect(VARIANT_HTTP_STATUS['403']).toBe(403);
    expect(VARIANT_HTTP_STATUS['404']).toBe(404);
    expect(VARIANT_HTTP_STATUS['410']).toBe(410);
    expect(VARIANT_HTTP_STATUS['429']).toBe(429);
    expect(VARIANT_HTTP_STATUS['500']).toBe(500);
    expect(VARIANT_HTTP_STATUS['503']).toBe(503);
  });

  it('offline is client-only — the service worker serves it without a server', () => {
    expect(VARIANT_HTTP_STATUS.offline).toBeNull();
  });
});
