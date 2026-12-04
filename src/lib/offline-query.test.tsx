// The offline foundation's unit contract (#254): the read-through
// wrapper answers network-first, falls back to the saved copy only on
// a transport failure, lets every server answer (including "no
// session") win, and — while a sign-out is pending — never touches the
// network at all. The identity store scopes saved copies per user, so
// another account's data is unreachable. jsdom has no IndexedDB, so the
// store runs on its in-memory fallback — the IDB wrapper is the same
// logic with a real store behind it.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { offlineRead, shellRenderHold } from './offline-query';
import {
  clearPendingSignOut,
  flushPendingSignOut,
  markPendingSignOut,
  pendingSignOut,
  rememberIdentity,
  savedClear,
  savedGet,
  savedPut,
  signOutLocally,
} from './offline-identity';

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** The transport failure every engine mints when the request never
 *  left the device. */
const offlineError = () => new TypeError('Failed to fetch');
/** A server ANSWER — a refusal, never "offline" (errors/catalogue). */
const serverError = () => {
  const error = new Error('Not allowed');
  (error as unknown as { status: number }).status = 403;
  return error;
};

describe('offline read-through (#254)', () => {
  afterEach(async () => {
    clearPendingSignOut();
    await savedClear();
    await settle();
  });

  it('answers network-first and saves the copy', async () => {
    const fetcher = vi.fn(() => Promise.resolve([{ id: 'w1', name: 'Alpha' }]));
    expect(await offlineRead('workspaces', fetcher, [])).toEqual([{ id: 'w1', name: 'Alpha' }]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(await savedGet('workspaces')).toEqual([{ id: 'w1', name: 'Alpha' }]);
  });

  it('serves the saved copy on a transport failure', async () => {
    await savedPut('workspaces', [{ id: 'w1', name: 'Alpha' }]);
    const fetcher = vi.fn(() => Promise.reject(offlineError()));
    expect(await offlineRead('workspaces', fetcher, [])).toEqual([{ id: 'w1', name: 'Alpha' }]);
  });

  it('propagates the failure when nothing was saved (the offline page)', async () => {
    const fetcher = vi.fn(() => Promise.reject(offlineError()));
    await expect(offlineRead('workspaces', fetcher, [])).rejects.toThrow('Failed to fetch');
  });

  it('a server answer wins — and never falls back to the saved copy', async () => {
    await savedPut('workspaces', [{ id: 'w1', name: 'Alpha' }]);
    const fetcher = vi.fn(() => Promise.reject(serverError()));
    await expect(offlineRead('workspaces', fetcher, [])).rejects.toThrow('Not allowed');
  });

  it('a null answer is the truth: the saved copy is cleared', async () => {
    await savedPut('me-ish', { stale: true });
    const fetcher = vi.fn(() => Promise.resolve(null));
    expect(await offlineRead('me-ish', fetcher, 'fallback')).toBeNull();
    expect(await savedGet('me-ish')).toBeNull();
  });

  it('while a sign-out is pending, answers locally without the network', async () => {
    markPendingSignOut('local');
    const fetcher = vi.fn((): Promise<unknown> => Promise.resolve('the server session'));
    expect(await offlineRead('me', fetcher, null)).toBeNull();
    expect(await offlineRead('workspaces', fetcher, [])).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('serves the saved identity to the me read after the network dies', async () => {
    await rememberIdentity({ id: 'u1', email: 'a@b.c' });
    const fetcher = vi.fn(() => Promise.reject(offlineError()));
    expect(await offlineRead('me', fetcher, null)).toEqual({ id: 'u1', email: 'a@b.c' });
  });
});

describe('the offline identity store (#254)', () => {
  afterEach(async () => {
    clearPendingSignOut();
    await savedClear();
    await settle();
  });

  it('scopes saved copies to the identity', async () => {
    await rememberIdentity({ id: 'u1', email: 'a@b.c' });
    await savedPut('workspaces', [{ id: 'w1' }]);
    expect(await savedGet('workspaces')).toEqual([{ id: 'w1' }]);
  });

  it('a different account sees none of the previous user’s data', async () => {
    await rememberIdentity({ id: 'u1', email: 'a@b.c' });
    await savedPut('workspaces', [{ id: 'w1', name: 'Alpha' }]);
    await rememberIdentity({ id: 'u2', email: 'd@e.f' });
    expect(await savedGet('workspaces')).toBeNull();
  });

  it('a null identity answer clears the record without touching others', async () => {
    await rememberIdentity({ id: 'u1', email: 'a@b.c' });
    await savedPut('workspaces', [{ id: 'w1' }]);
    await rememberIdentity(null);
    expect(await savedGet('me')).toBeNull();
  });

  it('signOutLocally clears identity, saved copies, and marks the pending sign-out', async () => {
    await rememberIdentity({ id: 'u1', email: 'a@b.c' });
    await savedPut('workspaces', [{ id: 'w1' }]);
    const endSession = vi.fn(() => Promise.resolve(true));
    await signOutLocally('u1', 'local', endSession);
    expect(await savedGet('workspaces')).toBeNull();
    // The server half ran too (the network was up): the flag does not
    // linger once the session actually ended.
    expect(endSession).toHaveBeenCalledOnce();
    expect(pendingSignOut()).toBe(false);
  });

  it('hands the server the auth cookies it removed, until the server answers', async () => {
    document.cookie = 'sb-test-auth-token=base64-abc; path=/';
    const endSession = vi.fn(() => Promise.reject(offlineError()));
    await signOutLocally('u1', 'local', endSession);
    expect(document.cookie).not.toContain('sb-test-auth-token');

    // A later try, with the cookie long gone from the browser.
    const retry = vi.fn(() => Promise.resolve(true));
    expect(await flushPendingSignOut(retry)).toBe(true);
    expect(retry).toHaveBeenCalledWith('local', 'sb-test-auth-token=base64-abc');
    expect(pendingSignOut()).toBe(false);
  });

  it('signOutLocally keeps the pending flag when the server half fails', async () => {
    await rememberIdentity({ id: 'u1', email: 'a@b.c' });
    const endSession = vi.fn(() => Promise.reject(offlineError()));
    await signOutLocally('u1', 'local', endSession);
    expect(pendingSignOut()).toBe(true);
  });
});

describe('the shell render hold (#254)', () => {
  it('is a server-side concern only — client reads get null', () => {
    expect(shellRenderHold()).toBeNull();
  });
});
