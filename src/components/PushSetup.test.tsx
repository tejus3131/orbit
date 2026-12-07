// The PushSetup renewal path's contract (#225): a subscription minted
// under a rotated VAPID key is dropped and re-minted with the CURRENT
// key (the server function is mocked; the byte comparison is the real
// push-key code), a successful sync shows no notice, and a failed one
// is surfaced — the bug class is silent breakage, so silence is the
// failing state. The service worker and Notification globals are fakes
// shaped like the browser's (jsdom ships neither).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@solidjs/testing-library';

const dbl = vi.hoisted(() => ({
  vapidKey: 'AA-current-key-base64url-encoded-value-00000000000000000000000000000000',
  getVapidPublicKey: vi.fn(async (): Promise<string | null> => null),
  savePushSubscription: vi.fn(async () => true),
  wireSwUpdates: vi.fn(),
  useOffline: () => () => false,
}));

vi.mock('../lib/push', () => dbl);
vi.mock('../lib/sw-update', () => ({ wireSwUpdates: dbl.wireSwUpdates }));
vi.mock('../lib/use-offline', () => ({ useOffline: dbl.useOffline }));

import { PushSetup } from './PushSetup';
import { keyBytes } from '../lib/push-key';

/** A subscription object shaped like PushSubscription, minted under
 *  `keyBase64url` (the real keyBytes feeds the comparison). */
const makeSubscription = (keyBase64url: string) => ({
  options: { applicationServerKey: keyBytes(keyBase64url).buffer },
  unsubscribe: vi.fn(async () => true),
  toJSON: () => ({
    endpoint: 'https://push.example/e1',
    keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
  }),
});

/** Install the browser fakes: permission granted, one registration. */
const installBrowser = (registration: { pushManager: object }) => {
  Object.defineProperty(globalThis, 'Notification', {
    configurable: true,
    value: { permission: 'granted', requestPermission: vi.fn() },
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: vi.fn(async () => registration),
      getRegistration: vi.fn(async () => registration),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
};

beforeEach(() => {
  dbl.getVapidPublicKey.mockImplementation(async () => dbl.vapidKey);
  dbl.savePushSubscription.mockClear().mockImplementation(async () => true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PushSetup renewal (#225)', () => {
  it('drops a subscription minted under a rotated key and re-subscribes with the current one', async () => {
    const stale = makeSubscription(
      'BB-stale-key-base64url-encoded-value-000000000000000000000000000000000',
    );
    const subscribe = vi.fn(
      async (_input: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) =>
        makeSubscription(dbl.vapidKey),
    );
    installBrowser({ pushManager: { getSubscription: vi.fn(async () => stale), subscribe } });

    render(() => <PushSetup />);

    await waitFor(() => expect(dbl.savePushSubscription).toHaveBeenCalledTimes(1));
    expect(stale.unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    const call = subscribe.mock.calls[0][0];
    expect(call.userVisibleOnly).toBe(true);
    expect(Array.from(call.applicationServerKey)).toEqual(Array.from(keyBytes(dbl.vapidKey)));
    expect(dbl.savePushSubscription).toHaveBeenCalledWith({
      endpoint: 'https://push.example/e1',
      p256dh: 'p256dh-value',
      auth: 'auth-value',
    });
    // A healthy sync never surfaces the failure notice.
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it('reuses a subscription minted under the current key without re-subscribing', async () => {
    const current = makeSubscription(dbl.vapidKey);
    const subscribe = vi.fn();
    installBrowser({ pushManager: { getSubscription: vi.fn(async () => current), subscribe } });

    render(() => <PushSetup />);

    await waitFor(() => expect(dbl.savePushSubscription).toHaveBeenCalledTimes(1));
    expect(current.unsubscribe).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it('surfaces a failed renewal instead of staying silent', async () => {
    const subscribe = vi.fn(async () => {
      throw new Error('push service down');
    });
    installBrowser({ pushManager: { getSubscription: vi.fn(async () => null), subscribe } });

    render(() => <PushSetup />);

    await waitFor(() =>
      expect(document.querySelector('[role="status"]')?.textContent).toContain(
        "couldn't be renewed",
      ),
    );
  });
});
