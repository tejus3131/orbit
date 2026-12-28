// The notice (ADR-0038): both answers where the law asks for a yes, "Got it"
// elsewhere, never again once answered, and never without analytics.
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ ask: true, available: true }));
vi.mock('../lib/telemetry', () => ({ trackingAvailable: () => world.available }));
vi.mock('../lib/tracking-choice', async (original) => ({
  ...(await original<typeof import('../lib/tracking-choice')>()),
  visitorMustBeAsked: () => Promise.resolve(world.ask),
}));

import { readTrackingChoice, trackingNoticeOpen } from '../lib/tracking-choice';
import { TrackingNotice } from './TrackingNotice';

const notice = () => screen.queryByRole('region', { name: 'How your use is recorded' });

beforeEach(() => {
  localStorage.clear();
  Object.assign(world, { ask: true, available: true });
});
afterEach(() => vi.clearAllMocks());

describe('TrackingNotice', () => {
  it('asks, and a no is kept', async () => {
    render(() => <TrackingNotice />);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(trackingNoticeOpen()).toBe(true);
    expect(screen.getByRole('button', { name: 'Allow' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Don’t allow' }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(readTrackingChoice()).toBe('off');
    expect(trackingNoticeOpen()).toBe(false);
  });

  it('informs elsewhere, and starts only on the click', async () => {
    world.ask = false;
    render(() => <TrackingNotice />);
    const button = await screen.findByRole('button', { name: 'Got it' });
    expect(readTrackingChoice()).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(readTrackingChoice()).toBe('on'));
  });

  it.each([
    ['already answered', () => localStorage.setItem('orbit:tracking', 'off')],
    ['no analytics in this build', () => void (world.available = false)],
  ])('stays away: %s', async (_, arrange) => {
    arrange();
    render(() => <TrackingNotice />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(notice()).toBeNull();
  });
});
