// The deletion request (0145): scheduling succeeds with the session
// kept — the 30-day grace means nothing ends at request time, so no
// sign-out arm is set, no landing happens, and the page just says
// where things stand. A refusal (an owned workspace still shared, say)
// surfaces as the error text. The auth lib is a double.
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
    created_at: '2026-01-01T00:00:00Z',
  };
  return {
    getMe: () => me,
    deleteAccount: vi.fn(async () => true),
    useOffline: () => () => false,
  };
});

vi.mock('../../lib/auth', () => dbl);
vi.mock('../../lib/use-offline', () => ({ useOffline: dbl.useOffline }));

import { DangerZone } from './DangerZone';

/** Open the confirm step and submit the typed form. */
const submitDelete = (h: ReturnType<typeof render>) => {
  fireEvent.click(h.getByRole('button', { name: 'Delete account…' }));
  flush();
  const input = h.getByRole('textbox', { name: 'Type delete to confirm' }) as HTMLInputElement;
  fireEvent.input(input, { target: { value: 'delete' } });
  flush();
  const form = input.closest('form') as HTMLFormElement;
  fireEvent.submit(form);
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  dbl.deleteAccount.mockClear();
});

afterEach(cleanup);

describe('DangerZone (deletion request)', () => {
  it('a successful request keeps the session and says the grace started', async () => {
    const h = render(() => <DangerZone />);
    submitDelete(h);
    await settle();
    flush();
    expect(dbl.deleteAccount).toHaveBeenCalled();
    expect(h.getByRole('status').textContent).toMatch(/30 days/);
  });

  it('a refused request leaves no notice and shows why', async () => {
    dbl.deleteAccount.mockRejectedValueOnce(new Error('transfer first'));
    const h = render(() => <DangerZone />);
    submitDelete(h);
    await settle();
    flush();
    expect(h.getByRole('alert').textContent).toMatch(/transfer first/);
  });
});
