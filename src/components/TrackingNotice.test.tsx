// The question (ADR-0044): the same for everyone, once for a visitor, again for
// an account only when the server says so, and never without analytics.
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createRouter } from '@solidjs/router';
import { createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ available: true, save: vi.fn() }));
vi.mock('../lib/telemetry', () => ({ trackingAvailable: () => world.available, track: vi.fn() }));
vi.mock('../lib/consent', () => ({ saveConsent: world.save }));
vi.mock('../lib/supabase-client', () => ({ browserClient: () => ({ getChannels: () => [] }) }));

import type { MeProfile } from '../lib/auth';
import { TERMS_VERSION, type Consent } from '../lib/consent-rules';
import { readTrackingChoice, trackingNoticeOpen } from '../lib/tracking-choice';
import { TrackingNotice } from './TrackingNotice';

const Router = createRouter({ routes: [] });
const notice = () => screen.queryByRole('region', { name: 'How your use is recorded' });
const account = (consent: Partial<Consent>) =>
  ({
    id: 'u1',
    consent: { terms: TERMS_VERSION, tracking: null, askAgain: false, ...consent },
  }) as MeProfile;
const show = (me: () => MeProfile | null) =>
  render(() => <Router>{() => <TrackingNotice me={me} />}</Router>);
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  world.available = true;
  world.save.mockReset().mockResolvedValue(true);
});

afterEach(cleanup);

describe('a visitor', () => {
  it('is asked with two equal answers, and a no is kept', async () => {
    show(() => null);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(trackingNoticeOpen()).toBe(true);
    const [yes, no] = ['Allow', 'Don’t allow'].map((name) => screen.getByRole('button', { name }));
    expect(yes!.className).toBe(no!.className);
    fireEvent.click(no!);
    await waitFor(() => expect(notice()).toBeNull());
    expect(readTrackingChoice()).toBe('off');
    expect(trackingNoticeOpen()).toBe(false);
    expect(world.save).not.toHaveBeenCalled();
  });

  it.each([
    ['already answered', () => localStorage.setItem('orbit:tracking', 'off')],
    ['no analytics in this build', () => void (world.available = false)],
    ['signing in', () => window.history.replaceState({}, '', '/auth')],
  ])('is left alone: %s', async (_, arrange) => {
    arrange();
    show(() => null);
    await settle();
    expect(notice()).toBeNull();
  });
});

describe('an account', () => {
  it('has the answer, and this browser follows it', async () => {
    localStorage.setItem('orbit:tracking', 'on');
    const [me, setMe] = createSignal(account({ tracking: false }));
    show(me);
    await waitFor(() => expect(readTrackingChoice()).toBe('off'));
    expect(notice()).toBeNull();
    setMe(account({ tracking: true }));
    await waitFor(() => expect(readTrackingChoice()).toBe('on'));
  });

  it('is asked again when it is time, and the answer goes to the account', async () => {
    show(() => account({ tracking: false, askAgain: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(world.save).toHaveBeenCalledWith({ tracking: true, place: 'again' });
  });

  it('says so when the answer did not save, and changes nothing', async () => {
    world.save.mockRejectedValue(new Error('down'));
    show(() => account({ tracking: false, askAgain: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(readTrackingChoice()).toBe('off');
  });

  it('is not asked before it accepted the terms', async () => {
    show(() => account({ terms: null, tracking: false, askAgain: true }));
    await settle();
    expect(notice()).toBeNull();
  });
});
