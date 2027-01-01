// Consent (ADR-0038): nothing is linked to a person before a yes, a yes
// survives what posthog-js forgets, and no search or invite link leaves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush } from 'solid-js';

import { cleanAddresses, cleanUrl } from './telemetry-urls';
import { consentingRuntime, type ConsentSdk } from './telemetry-sdk';
import {
  chooseTracking,
  onTrackingChoice,
  readTrackingChoice,
  trackingChoice,
} from './tracking-choice';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

function fakeSdk() {
  let granted = false;
  const calls: string[] = [];
  const sdk: ConsentSdk = {
    has_opted_in_capturing: () => granted,
    opt_in_capturing: () => {
      granted = true;
      calls.push('in');
    },
    opt_out_capturing: () => {
      granted = false;
      calls.push('out');
    },
    // Like the real one: a sign-out also forgets the consent.
    reset: () => {
      granted = false;
      calls.push('reset');
    },
    identify: (id, person) =>
      void calls.push(`identify ${id}${person ? ` as ${person.name}` : ''}`),
    register: () => void calls.push('register'),
    capture: (event) => void calls.push(event),
    setPersonPropertiesForFlags: () => {},
    resetPersonPropertiesForFlags: () => {},
    reloadFeatureFlags: () => {},
  };
  return { sdk, calls, granted: () => granted };
}

describe('what the SDK is told', () => {
  it('counts without an account until a yes, then links it at once', () => {
    const { sdk, calls } = fakeSdk();
    const runtime = consentingRuntime(sdk, null);
    runtime.identify('user-1');
    runtime.capture('card_created');
    expect(calls).toEqual(['register', 'card_created']);
    runtime.setChoice('on');
    expect(calls.slice(2)).toEqual(['in', 'register', 'identify user-1']);
  });

  it('a yes survives a sign-out, and the next account is linked', () => {
    const { sdk, calls, granted } = fakeSdk();
    const runtime = consentingRuntime(sdk, 'on');
    runtime.identify('user-1');
    calls.length = 0;
    runtime.reset();
    expect(calls).toEqual(['reset', 'in', 'register']);
    expect(granted()).toBe(true);
    runtime.identify('user-2');
    expect(calls.at(-1)).toBe('identify user-2');
  });

  it('a name waits for the yes too, and does not pass to the next account', () => {
    const { sdk, calls } = fakeSdk();
    const runtime = consentingRuntime(sdk, null);
    runtime.identify('user-1', { name: 'Ada' });
    expect(calls).toEqual(['register']);
    runtime.setChoice('on');
    expect(calls.at(-1)).toBe('identify user-1 as Ada');
    runtime.reset();
    runtime.identify('user-2');
    expect(calls.at(-1)).toBe('identify user-2');
  });

  it('a no after a yes stops it', () => {
    const { sdk, granted } = fakeSdk();
    const runtime = consentingRuntime(sdk, 'on');
    runtime.setChoice('off');
    expect(granted()).toBe(false);
  });
});

describe('the answer', () => {
  it('is kept, shown and told', () => {
    const heard: unknown[] = [];
    const stop = onTrackingChoice((choice) => heard.push(choice));
    chooseTracking('on');
    flush();
    expect(readTrackingChoice()).toBe('on');
    expect(trackingChoice()).toBe('on');
    // Another tab.
    dispatchEvent(new StorageEvent('storage', { key: 'orbit:tracking', newValue: 'off' }));
    stop();
    chooseTracking('on');
    expect(heard).toEqual(['on', 'off']);
  });
});

describe('addresses', () => {
  it.each([
    ['https://orbit.test/search?q=salary&utm_source=x#c', 'https://orbit.test/search?utm_source=x'],
    ['https://orbit.test/invite/s3cret?a=1', 'https://orbit.test/invite/…'],
    ['/invite/s3cret', '/invite/…'],
    ['/auth/confirm?token_hash=abc', '/auth/confirm'],
    ['https://orbit.test/b/123', 'https://orbit.test/b/123'],
    ['https://orbit.test', 'https://orbit.test'],
  ])('%s becomes %s', (from, to) => {
    expect(cleanUrl(from)).toBe(to);
  });

  it('are found anywhere in an event, keys included; the rest is untouched', () => {
    const at = new Date(0);
    expect(
      cleanAddresses({
        $current_url: 'https://orbit.test/search?q=x',
        $heatmap_data: { 'https://orbit.test/search?q=x': [{ x: 1 }] },
        name: 'what? no address',
        at,
        none: null,
      }),
    ).toEqual({
      $current_url: 'https://orbit.test/search',
      $heatmap_data: { 'https://orbit.test/search': [{ x: 1 }] },
      name: 'what? no address',
      at,
      none: null,
    });
  });
});
