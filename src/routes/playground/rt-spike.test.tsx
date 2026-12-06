// The rt-spike route's gate must be hydration-safe (card #315): the server
// always renders the gate as off (gate.ts), so the first client render must
// agree. The route holds the gate in a signal that starts null (the SSR
// value) and reads the real flag in onSettled. The first test pins that
// timing — when the gate is read, the SSR-shaped tree must already be
// mounted, not the instrument; the rest pin each branch.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@solidjs/testing-library';

const gateState = vi.hoisted(() => ({ capture: false, htmlAtRead: '' }));

vi.mock('../../lib/rt/gate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/rt/gate')>();
  return {
    ...actual,
    rtSpikeEnabled: () => {
      const on = actual.rtSpikeEnabled();
      if (gateState.capture) gateState.htmlAtRead = document.body.innerHTML;
      return on;
    },
  };
});

import RtSpikePage from './rt-spike';

function visit(search: string): void {
  window.history.replaceState(null, '', `/playground/rt-spike${search}`);
}

afterEach(() => {
  cleanup();
  gateState.capture = false;
  gateState.htmlAtRead = '';
  visit('');
  document.cookie = 'rt_spike=; path=/; max-age=0';
});

describe('RtSpikePage — the gate is read after hydration', () => {
  it('reads the gate with the SSR-shaped tree mounted, never the instrument', () => {
    gateState.capture = true;
    visit('?rt=1');
    render(() => <RtSpikePage />);
    // Before the fix the gate ran during render, so the instrument's DOM
    // (and the hydration mismatch) came first.
    expect(gateState.htmlAtRead).toContain('Checking the spike flag');
    expect(gateState.htmlAtRead).not.toContain('Board id');
  });

  it('renders the instrument once ?rt=1 settles', async () => {
    visit('?rt=1');
    render(() => <RtSpikePage />);
    await waitFor(() => expect(screen.getByText('Board id')).toBeInTheDocument());
    expect(screen.queryByText(/spike's v2 path is gated/)).not.toBeInTheDocument();
  });

  it('renders the gated notice when the flag is off', async () => {
    visit('');
    render(() => <RtSpikePage />);
    await waitFor(() => expect(screen.getByText(/spike's v2 path is gated/)).toBeInTheDocument());
    expect(screen.queryByText('Board id')).not.toBeInTheDocument();
  });

  it('?rt=0 keeps the gated notice even with the cookie set', async () => {
    document.cookie = 'rt_spike=1; path=/';
    visit('?rt=0');
    render(() => <RtSpikePage />);
    await waitFor(() => expect(screen.getByText(/spike's v2 path is gated/)).toBeInTheDocument());
    expect(screen.queryByText('Board id')).not.toBeInTheDocument();
  });
});
