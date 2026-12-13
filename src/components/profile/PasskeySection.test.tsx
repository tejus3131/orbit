// Swapping Remove for the confirm pair must not drop keyboard focus, and a
// removal is announced.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';

import type { MeProfile } from '../../lib/auth';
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
  it('keeps focus through confirm, keep and remove', async () => {
    stubs.list.mockResolvedValueOnce([{ id: 'p1', created_at: '2026-12-01T00:00:00Z' }]);
    stubs.list.mockResolvedValue([]);
    stubs.remove.mockResolvedValue(null);
    const screen = render(() => <PasskeySection profile={() => ({}) as MeProfile} />);
    const button = (name: string) => screen.getByRole('button', { name });
    await waitFor(() => button('Remove…'));

    fireEvent.click(button('Remove…'));
    expect(button('Keep')).toHaveFocus();
    fireEvent.click(button('Keep'));
    expect(button('Remove…')).toHaveFocus();

    fireEvent.click(button('Remove…'));
    fireEvent.click(button('Remove passkey'));
    await waitFor(() => expect(button('Add a passkey')).toHaveFocus());
    expect(screen.getByText('Passkey removed.')).toHaveAttribute('role', 'status');
  });
});
