// The spike flag gate's unit tests (card #133): the flag OFF decision
// must be the default everywhere — no param and no cookie means today's
// path, byte for byte.
import { describe, expect, it } from 'vitest';

import { RT_SPIKE_COOKIE, rtCookieEnabled, rtParam } from './gate';

describe('rtParam', () => {
  it('reads ?rt=1 as on', () => {
    expect(rtParam('?rt=1')).toBe(true);
    expect(rtParam('/b/abc?rt=1&x=2')).toBe(true);
  });

  it('reads ?rt=0 as an explicit off', () => {
    expect(rtParam('?rt=0')).toBe(false);
  });

  it('is null when the param is absent', () => {
    expect(rtParam('')).toBeNull();
    expect(rtParam('?board=abc')).toBeNull();
  });

  it('treats any other value as absent (fail closed, never truthy)', () => {
    expect(rtParam('?rt=true')).toBeNull();
    expect(rtParam('?rt=2')).toBeNull();
  });
});

describe('rtCookieEnabled', () => {
  it('is false without a cookie', () => {
    expect(rtCookieEnabled(null)).toBe(false);
    expect(rtCookieEnabled(undefined)).toBe(false);
    expect(rtCookieEnabled('')).toBe(false);
  });

  it('is false when the cookie is off or absent from the jar', () => {
    expect(rtCookieEnabled(`${RT_SPIKE_COOKIE}=0`)).toBe(false);
    expect(rtCookieEnabled('session=abc; other=1')).toBe(false);
  });

  it('is true only for the exact on value', () => {
    expect(rtCookieEnabled(`${RT_SPIKE_COOKIE}=1`)).toBe(true);
    expect(rtCookieEnabled(`session=abc; ${RT_SPIKE_COOKIE}=1; theme=dark`)).toBe(true);
  });

  it('does not match a name that merely contains the flag name', () => {
    expect(rtCookieEnabled(`x${RT_SPIKE_COOKIE}=1`)).toBe(false);
  });
});
