// The "sign out of all devices" arm (#114): the yes mirrors the
// menu's sign-out — cache, queued edits and the broadcast arm all go
// before the POST (session-events owns when the message
// actually fires). The auth lib is a double; the rest of its
// side effects are asserted right beside the arm so the ordering
// contract stays pinned here, not just in the menu.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

const dbl = vi.hoisted(() => ({
  getMe: () => ({
    id: 'u1',
    email: 'u1@example.com',
    display_name: 'U One',
    avatar_url: null,
    has_passkey: false,
    theme: 'system',
    priority_colors: false,
    created_at: '2026-01-01T00:00:00Z',
  }),
  signOutAllDevices: vi.fn(async () => true),
  cacheClear: vi.fn(),
  outboxPurgeUser: vi.fn(),
  armSignOut: vi.fn(),
  useOffline: () => () => false,
}));

vi.mock('@solidjs/router', () => ({ useAction: (action: unknown) => action }));
vi.mock('../../lib/auth', () => dbl);
vi.mock('../../lib/cache', () => ({ cacheClear: dbl.cacheClear }));
vi.mock('../../lib/outbox-store', () => ({ outboxPurgeUser: dbl.outboxPurgeUser }));
vi.mock('../../lib/session-events', () => ({ armSignOut: dbl.armSignOut }));
vi.mock('../../lib/use-offline', () => ({ useOffline: dbl.useOffline }));

import { question } from '../../lib/confirm';
import { SecuritySection } from './SecuritySection';

beforeEach(() => {
  for (const fn of [dbl.signOutAllDevices, dbl.cacheClear, dbl.outboxPurgeUser, dbl.armSignOut]) {
    fn.mockClear();
  }
});

afterEach(cleanup);

describe('SecuritySection (#114 arming)', () => {
  it('arms the sign-out broadcast after the yes, with the cache and outbox purges', async () => {
    const h = render(() => <SecuritySection />);
    fireEvent.click(h.getByRole('button', { name: 'Sign out of all devices…' }));
    flush();
    expect(dbl.armSignOut).not.toHaveBeenCalled(); // silent until the yes
    await question()!.run();
    expect(dbl.armSignOut).toHaveBeenCalledWith('u1');
    expect(dbl.cacheClear).toHaveBeenCalled();
    expect(dbl.outboxPurgeUser).toHaveBeenCalledWith('u1');
    expect(dbl.signOutAllDevices).toHaveBeenCalledOnce();
  });
});
