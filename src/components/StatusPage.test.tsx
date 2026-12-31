// StatusPage.test.tsx header: the variants' one shape with the presets and
// the wiring-site overrides. The 429's countdown and the 403's request
// states are real logic (a timer, a promise), so they are tested against
// fake clocks and deferred promises, not assumed.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, fireEvent, waitFor } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { StatusPage } from './StatusPage';

afterEach(() => {
  // The tests share one document and renders are never auto-removed —
  // clean up so queries stay scoped to the test that made them.
  cleanup();
  vi.useRealTimers();
});

describe('the mark', () => {
  it.each([
    ['500', 'issue'],
    ['offline', 'offline'],
  ] as const)('%s shows it', async (variant, state) => {
    const { container } = render(() => <StatusPage variant={variant} />);
    await waitFor(() =>
      expect(container.querySelector('.orb-mark')).toHaveAttribute('data-state', state),
    );
  });

  it('a wrong address or a missing right is not a breakdown, and has none', async () => {
    const { container } = render(() => (
      <>
        <StatusPage variant="404" />
        <StatusPage variant="403" />
        <StatusPage variant="500" />
      </>
    ));
    await waitFor(() => expect(container.querySelectorAll('.orb-mark')).toHaveLength(1));
  });
});

describe('the variant presets', () => {
  it('404 — back to the boards as the primary, Search as the secondary', () => {
    const { getByRole } = render(() => <StatusPage variant="404" />);
    expect(getByRole('heading', { level: 1 }).textContent).toBe('Page not found');
    expect(getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/home');
    expect(getByRole('link', { name: 'Search' })).toHaveAttribute('href', '/search');
  });

  it('401 — the sign-in action is a link the wiring can point through `next`', () => {
    const { getByRole } = render(() => (
      <StatusPage variant="401" primary={{ label: 'Sign in', href: '/auth?next=%2Fprofile' }} />
    ));
    expect(getByRole('heading', { level: 1 }).textContent).toBe('Sign in to continue');
    expect(getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth?next=%2Fprofile');
  });

  it('403 — names the board problem and offers the way back', () => {
    const { getByRole, queryByRole } = render(() => <StatusPage variant="403" />);
    expect(getByRole('heading', { level: 1 }).textContent).toBe(
      "You don't have access to this board",
    );
    expect(getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
    // No fabricated "Request access" without a live flow behind it.
    expect(queryByRole('button', { name: 'Request access' })).not.toBeInTheDocument();
  });

  it('403 — with onRequestAccess the primary becomes the request and the back-link demotes to secondary', async () => {
    const onRequestAccess = vi.fn();
    const { getByRole } = render(() => (
      <StatusPage variant="403" onRequestAccess={onRequestAccess} />
    ));
    fireEvent.click(getByRole('button', { name: 'Request access' }));
    expect(onRequestAccess).toHaveBeenCalledTimes(1);
    expect(getByRole('link', { name: 'Back to Home' })).toBeInTheDocument();
    await waitFor(() => expect(getByRole('button', { name: 'Request sent' })).toBeDisabled());
  });

  it('403 — the request button is pending (and inert) while the call is in flight, then sent and done', async () => {
    let resolveCall: (() => void) | undefined;
    const onRequestAccess = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCall = resolve;
        }),
    );
    const { getByRole } = render(() => (
      <StatusPage variant="403" onRequestAccess={onRequestAccess} />
    ));
    fireEvent.click(getByRole('button', { name: 'Request access' }));
    // Reads lag writes (Solid 2.0) — the pending label lands after a flush.
    flush();
    const pending = getByRole('button', { name: 'Requesting…' });
    expect(pending).toBeDisabled();
    // A second click while in flight must not re-send (the guard, not the
    // disabled attribute, is the contract — the DOM can lag a frame).
    fireEvent.click(pending);
    expect(onRequestAccess).toHaveBeenCalledTimes(1);
    resolveCall?.();
    await waitFor(() => expect(getByRole('button', { name: 'Request sent' })).toBeDisabled());
  });

  it('403 — a failed request shows the error state and the retry re-sends', async () => {
    const onRequestAccess = vi
      .fn()
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValueOnce(undefined);
    const { getByRole } = render(() => (
      <StatusPage variant="403" onRequestAccess={onRequestAccess} />
    ));
    fireEvent.click(getByRole('button', { name: 'Request access' }));
    const retry = await waitFor(() => getByRole('button', { name: "Couldn't send — try again" }));
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    expect(onRequestAccess).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(getByRole('button', { name: 'Request sent' })).toBeDisabled());
  });

  it('500 — Retry calls the action the boundary handed over (the reset)', () => {
    const reset = vi.fn();
    const { getByRole } = render(() => (
      <StatusPage variant="500" primary={{ label: 'Retry', onClick: reset }} />
    ));
    fireEvent.click(getByRole('button', { name: 'Retry' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('503 maintenance — honestly offers no action', () => {
    const { getByRole, queryByRole } = render(() => <StatusPage variant="503" />);
    expect(getByRole('heading', { level: 1 }).textContent).toBe('Down for maintenance');
    expect(queryByRole('button')).not.toBeInTheDocument();
    expect(queryByRole('link')).not.toBeInTheDocument();
  });

  it('offline — the in-app face of the service worker page', () => {
    const { getByRole } = render(() => <StatusPage variant="offline" />);
    expect(getByRole('heading', { level: 1 }).textContent).toBe("You're offline");
    expect(getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('the slots', () => {
  it('error ID renders when the caller has one — and stays silent otherwise', () => {
    const withId = render(() => <StatusPage variant="500" errorId="orb-abc123" />);
    expect(withId.getByText('Error ID: orb-abc123')).toBeInTheDocument();
    withId.unmount();
    const without = render(() => <StatusPage variant="500" />);
    expect(without.queryByText(/Error ID:/)).not.toBeInTheDocument();
  });

  it('title/message overrides replace the preset copy (the 410 card flavor)', () => {
    const { getByRole, getByText } = render(() => (
      <StatusPage
        variant="410"
        title="That card is resolved"
        message="The card this page pointed at has been resolved."
      />
    ));
    expect(getByRole('heading', { level: 1 }).textContent).toBe('That card is resolved');
    expect(getByText('The card this page pointed at has been resolved.')).toBeInTheDocument();
  });
});

describe('the 429 retry countdown', () => {
  it('counts down and unlocks the retry at zero', async () => {
    vi.useFakeTimers();
    const { getByRole } = render(() => <StatusPage variant="429" retryAfterSeconds={2} />);
    // Reads lag writes (Solid 2.0) — the onSettled seeding lands after a flush.
    flush();
    const button = getByRole('button');
    expect(button.textContent).toBe('Retry in 2s');
    expect(button).toBeDisabled();
    vi.advanceTimersByTime(2000);
    flush();
    await waitFor(() => expect(getByRole('button').textContent).toBe('Try again'));
    expect(getByRole('button')).toBeEnabled();
  });
});
