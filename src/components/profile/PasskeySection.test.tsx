// Removing a passkey asks first, keeps the keyboard somewhere useful and is
// announced.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';

import { flush } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { ConfirmHost } from '../ConfirmHost';
import { PasskeySection } from './PasskeySection';

const stubs = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn() }));

vi.mock('@solidjs/router', () => ({ revalidate: vi.fn() }));
vi.mock('../../lib/passkey', () => ({
  addPasskey: vi.fn(),
  listPasskeys: () => stubs.list(),
  removePasskey: (id: string) => stubs.remove(id),
}));

afterEach(cleanup);

describe('PasskeySection', () => {
  it('asks first, says it is gone, and moves on to the next button', async () => {
    stubs.list.mockResolvedValueOnce([{ id: 'p1', created_at: '2026-12-01T00:00:00Z' }]);
    stubs.list.mockResolvedValue([]);
    stubs.remove.mockResolvedValue(null);
    const screen = render(() => (
      <>
        <PasskeySection profile={() => ({}) as MeProfile} />
        <ConfirmHost />
      </>
    ));
    const button = (name: string) => screen.getByRole('button', { name });
    await waitFor(() => button('Remove passkey…'));

    fireEvent.click(button('Remove passkey…'));
    flush();
    expect(stubs.remove).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove passkey' }));
    await waitFor(() => expect(button('Add a passkey')).toHaveFocus());
    expect(stubs.remove).toHaveBeenCalledWith('p1');
    expect(screen.getByText('Passkey removed.')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
