// The VAPID key comparison's contract (#225): a subscription is only
// reusable while its applicationServerKey IS the server's current
// public key — anything else (a rotated key, a missing key, a
// different-length buffer) must read as a mismatch so the caller
// re-subscribes instead of saving a dead endpoint.
import { describe, expect, it } from 'vitest';

import { keyBytes, subscriptionKeyMatches } from './push-key';

/** A deterministic base64url key of a given byte length (VAPID public
 * keys are 65 bytes; the comparison must not care about the shape). */
const makeKey = (seed: string, length = 65): string => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    bytes[i] = (seed.charCodeAt(i % seed.length) * 7 + i * 13) % 256;
  }
  const binary = String.fromCharCode(...bytes);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

describe('subscriptionKeyMatches', () => {
  it('matches when the subscription was minted with the current key', () => {
    const key = makeKey('current');
    expect(subscriptionKeyMatches(keyBytes(key).buffer, key)).toBe(true);
  });

  it('accepts the key as bytes or as a buffer', () => {
    const key = makeKey('current');
    expect(subscriptionKeyMatches(keyBytes(key), key)).toBe(true);
    expect(subscriptionKeyMatches(keyBytes(key).buffer, key)).toBe(true);
  });

  it('mismatches after the key was rotated', () => {
    const old = makeKey('rotated-away');
    const current = makeKey('current');
    expect(subscriptionKeyMatches(keyBytes(old).buffer, current)).toBe(false);
    expect(subscriptionKeyMatches(keyBytes(current).buffer, old)).toBe(false);
  });

  it('treats a missing applicationServerKey as a mismatch', () => {
    const key = makeKey('current');
    expect(subscriptionKeyMatches(null, key)).toBe(false);
    expect(subscriptionKeyMatches(undefined, key)).toBe(false);
  });

  it('mismatches a different-length buffer without reading past it', () => {
    const key = makeKey('current');
    const shorter = makeKey('current', 32);
    expect(subscriptionKeyMatches(keyBytes(shorter).buffer, key)).toBe(false);
  });
});

describe('keyBytes', () => {
  it('decodes unpadded base64url', () => {
    const key = makeKey('current');
    const bytes = keyBytes(key);
    expect(bytes).toHaveLength(65);
    expect(keyBytes(`${key}=`)).toEqual(bytes); // padding tolerated
  });
});
