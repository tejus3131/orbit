// The shared network-failure classifier (lib/errors/network.ts): the
// one verdict every surface asks before it says anything else. The
// contract under test is the brief's whole point — transport failures
// (a fetch that never reached a server answer) are offline, server
// ANSWERS (catalogue raises, the no-session signal, any status the
// server chose) never are, and the user-facing copies route through it
// (errorMessage, the status-page bridge, the failures tray's reason).
import { describe, expect, it } from 'vitest';

import { AuthRequiredError } from '../auth-required';
import { errorMessage } from '../error-message';
import { OrbitError } from './catalogue';
import { isNetworkFailure, isTransportFailure, OFFLINE_MESSAGE } from './network';
import { statusVariantForCause } from './status-variant';
import { opReason } from '../op-failures';

describe('isNetworkFailure — transport shapes', () => {
  it('reads the fetch rejections every engine mints', () => {
    expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkFailure(new Error('Load failed'))).toBe(true);
    expect(isNetworkFailure(new Error('fetch failed'))).toBe(true);
    expect(isNetworkFailure(new Error('NetworkError when attempting to fetch resource.'))).toBe(
      true,
    );
  });

  it('reads supabase auth-js by its name (message wording may vary)', () => {
    expect(isNetworkFailure({ name: 'AuthRetryableFetchError', message: 'whatever' })).toBe(true);
  });

  it('reads request timeouts as transport', () => {
    expect(isNetworkFailure({ name: 'TimeoutError', message: '' })).toBe(true);
    expect(isNetworkFailure({ name: 'AbortError', message: 'signal' })).toBe(true);
  });

  it('reads a failed dynamic import of a route chunk as transport', () => {
    expect(isNetworkFailure(new TypeError('Failed to fetch dynamically imported module'))).toBe(
      true,
    );
    expect(isNetworkFailure(new Error('Importing a module script failed.'))).toBe(true);
  });

  it('is not every error — a bug is a bug, not offline', () => {
    expect(isNetworkFailure(new Error('boom'))).toBe(false);
    expect(isNetworkFailure(null)).toBe(false);
    expect(isNetworkFailure('a string')).toBe(false);
  });
});

describe('isNetworkFailure — a server answer is never offline', () => {
  it('keeps catalogue raises the server chose', () => {
    expect(isNetworkFailure(new OrbitError('FORBIDDEN', 'no'))).toBe(false);
    expect(isNetworkFailure({ name: 'ORB_READ_ONLY', message: 'view only' })).toBe(false);
  });

  it('keeps the no-session signal (card #251 owns its handling)', () => {
    expect(isNetworkFailure(new AuthRequiredError())).toBe(false);
  });

  it('keeps real HTTP statuses the server answered with', () => {
    expect(isNetworkFailure({ status: 500, message: 'internal' })).toBe(false);
    expect(isNetworkFailure({ status: 503, message: 'Failed to fetch the upstream' })).toBe(false);
    expect(isNetworkFailure({ status: 404, message: 'not found' })).toBe(false);
  });
});

describe('the copies route through the classifier', () => {
  it('errorMessage says the one offline sentence, never the fetch text', () => {
    expect(errorMessage(new TypeError('Failed to fetch'))).toBe(OFFLINE_MESSAGE);
    expect(errorMessage(new TypeError('Failed to fetch'), 'Could not create the workspace')).toBe(
      OFFLINE_MESSAGE,
    );
  });

  it('errorMessage keeps a server answer its own message', () => {
    expect(errorMessage(new OrbitError('FORBIDDEN', 'you cannot'))).toBe('you cannot');
    expect(errorMessage(new Error('boom'), 'Could not save')).toBe('boom');
  });

  it('statusVariantForCause maps a network failure to the offline page', () => {
    expect(statusVariantForCause(new TypeError('Failed to fetch'))).toBe('offline');
    // Auth stays auth — the expired-session work (card #251) is untouched.
    expect(statusVariantForCause(new AuthRequiredError())).toBe('401');
    expect(statusVariantForCause(new OrbitError('NOT_FOUND', 'gone'))).toBe('404');
    expect(statusVariantForCause(new Error('boom'))).toBeNull();
  });

  it('opReason says offline — never the raw transport text, never generic', () => {
    // The engine stores errorMessage(error) on the op; offline that is
    // the classifier's sentence.
    expect(opReason({ error: OFFLINE_MESSAGE })).toBe("You're offline — the change was not saved");
    // A raw needle that slipped through is still never shown raw.
    expect(opReason({ error: 'Failed to fetch' })).toBe(
      'Something went wrong — the change was not saved',
    );
    expect(opReason({ error: 'Timed out' })).toBe('Timed out — the change was not saved');
  });
});

describe('isNetworkFailure — the device verdict', () => {
  // The tracker's heartbeat probe (offline-state.ts) needs a turn to
  // re-read after the browser's online event — settle before asserting
  // recovery, the way the app itself waits on the probe. These tests run
  // LAST on purpose: the offline window they open outlives them (the
  // probe budget holds recovery back), and nothing after may read the
  // verdict as online.
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  };

  it('treats any failure as offline while the browser says there is no network', async () => {
    window.dispatchEvent(new window.Event('offline'));
    try {
      // No message needle at all — the device verdict is decisive.
      expect(isNetworkFailure(new Error('boom'))).toBe(true);
      expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBe(true);
    } finally {
      window.dispatchEvent(new window.Event('online'));
    }
    await settle();
    expect(isNetworkFailure(new Error('boom'))).toBe(false);
  });

  it('isTransportFailure is the shape-only half (no device read)', () => {
    window.dispatchEvent(new window.Event('offline'));
    // The outbox's half: it folds in its own connectivity verdict
    // (degraded parks too), so the shape check must not double-ask the
    // device — a needle-less error stays a non-transport error even
    // while the browser says offline.
    expect(isTransportFailure(new Error('boom'))).toBe(false);
    expect(isTransportFailure(new TypeError('Failed to fetch'))).toBe(true);
  });
});
