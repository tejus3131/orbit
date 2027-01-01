// The delete-account arm (#114): the strong broadcast is armed only
// when the delete SUCCEEDS — a refused delete leaves no arm behind, so
// no later, unrelated end of the session can speak this tab's explicit
// truth by mistake (unlike the menu's form POST, this handler has a
// success boundary to arm at). The auth lib and the router are doubles;
// the arm is asserted against the failure path too.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

const dbl = vi.hoisted(() => {
  const me = {
    id: 'u1',
    email: 'u1@example.com',
    display_name: 'U One',
    avatar_url: null,
    has_passkey: false,
    theme: 'system',
    priority_colors: false,
    created_at: '2026-01-01T00:00:00Z',
  };
  return {
    getMe: () => me,
    deleteAccount: vi.fn(async () => true),
    navigate: vi.fn(),
    revalidate: vi.fn(),
    outboxPurgeUser: vi.fn(),
    armSignOut: vi.fn(),
    useOffline: () => () => false,
  };
});

vi.mock('@solidjs/router', () => ({
  useNavigate: () => dbl.navigate,
  revalidate: dbl.revalidate,
}));
vi.mock('../../lib/auth', () => dbl);
vi.mock('../../lib/outbox-store', () => ({ outboxPurgeUser: dbl.outboxPurgeUser }));
vi.mock('../../lib/session-events', () => ({ armSignOut: dbl.armSignOut }));
vi.mock('../../lib/use-offline', () => ({ useOffline: dbl.useOffline }));

import { ConfirmHost } from '../ConfirmHost';
import { DangerZone } from './DangerZone';

/** Open the confirm step and submit the typed form. */
const submitDelete = async (h: ReturnType<typeof render>) => {
  fireEvent.click(h.getByRole('button', { name: 'Delete account…' }));
  flush();
  const input = (await h.findByRole('textbox', {
    name: 'Type “delete” to confirm',
  })) as HTMLInputElement;
  fireEvent.input(input, { target: { value: 'delete' } });
  flush();
  const form = input.closest('form') as HTMLFormElement;
  fireEvent.submit(form);
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  for (const fn of [
    dbl.deleteAccount,
    dbl.navigate,
    dbl.revalidate,
    dbl.outboxPurgeUser,
    dbl.armSignOut,
  ]) {
    fn.mockClear();
  }
});

afterEach(cleanup);

describe('DangerZone (#114 arming)', () => {
  it('arms the broadcast on success, before the session read is revalidated', async () => {
    const h = render(() => (
      <>
        <DangerZone />
        <ConfirmHost />
      </>
    ));
    await submitDelete(h);
    await settle();
    flush();
    expect(dbl.deleteAccount).toHaveBeenCalled();
    expect(dbl.armSignOut).toHaveBeenCalledWith('u1');
    expect(dbl.revalidate).toHaveBeenCalledWith('me');
    expect(dbl.navigate).toHaveBeenCalledWith('/auth?deletion=scheduled');
  });

  it('a refused delete leaves no arm behind', async () => {
    dbl.deleteAccount.mockRejectedValueOnce(new Error('transfer first'));
    const h = render(() => (
      <>
        <DangerZone />
        <ConfirmHost />
      </>
    ));
    await submitDelete(h);
    await settle();
    flush();
    expect(dbl.armSignOut).not.toHaveBeenCalled();
    expect(dbl.navigate).not.toHaveBeenCalled();
  });
});
