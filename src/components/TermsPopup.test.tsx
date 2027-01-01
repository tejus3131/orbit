// The popup after the terms changed (ADR-0064): one button for most people, and the
// question about recording only for a yes that no longer covers what we record.
import { createRouter } from '@solidjs/router';
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../lib/telemetry', () => ({ trackingAvailable: () => true, track: vi.fn() }));
vi.mock('../lib/consent', () => ({ saveConsent: world.save }));
vi.mock('../lib/supabase-client', () => ({ browserClient: () => ({ getChannels: () => [] }) }));

import { signOut, type MeProfile } from '../lib/auth';
import { TermsPopup } from './TermsPopup';

const Router = createRouter({ routes: [] });
const show = (tracking: boolean | null) =>
  render(() => (
    <Router>
      {() => (
        <TermsPopup
          signOut={signOut}
          me={() =>
            ({
              id: 'u1',
              email: 'ada@orbit.test',
              consent: { terms: '2025-01-01', tracking, askAgain: false },
            }) as MeProfile
          }
        />
      )}
    </Router>
  ));
const box = () => screen.queryByRole('checkbox');
const agree = () => fireEvent.click(screen.getByRole('button', { name: 'Agree and continue' }));

beforeEach(() => {
  localStorage.clear();
  world.save.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

it.each([false, null])('asks for the terms only when the answer was %s', async (tracking) => {
  show(tracking);
  expect(box()).toBeNull();
  agree();
  await waitFor(() =>
    expect(world.save).toHaveBeenCalledWith({ terms: true, tracking: undefined, place: 'again' }),
  );
});

it.each([true, false])('asks an older yes again, not ticked in advance: %s', async (tick) => {
  show(true);
  expect((box() as HTMLInputElement).checked).toBe(false);
  if (tick) fireEvent.click(box()!);
  flush();
  agree();
  await waitFor(() =>
    expect(world.save).toHaveBeenCalledWith({ terms: true, tracking: tick, place: 'again' }),
  );
});

it('says so when it did not save, and can be tried again', async () => {
  world.save.mockRejectedValueOnce(new Error('nope'));
  show(false);
  agree();
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  agree();
  await waitFor(() => expect(world.save).toHaveBeenCalledTimes(2));
});
