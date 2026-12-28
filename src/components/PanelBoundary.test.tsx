// PanelBoundary (card #118): the per-panel error boundary's contract.
// The acceptance core: a fault in ONE panel leaves the others
// interactive, the error ID the user sees is the one the boundary's $exception
// telemetry event carries, and Retry heals the panel once the fault is
// gone. Faults arrive through the dev-only ?fault=<panel> seam — the
// same seam the e2e journey uses.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';
import type { JSX } from '@solidjs/web';
import { createSignal } from 'solid-js';

import { PanelBoundary } from './PanelBoundary';
import { OrbitError } from '../lib/errors/catalogue';
import { setTelemetryRuntimeForTests, type TelemetryRuntime } from '../lib/telemetry';
import { __resetErrorReportingForTests } from '../lib/errors/report';

type Captured = { event: string; properties: Record<string, unknown> };

function fakeRuntime(): { runtime: TelemetryRuntime; captured: Captured[] } {
  const captured: Captured[] = [];
  return {
    captured,
    runtime: {
      identify: () => {},
      reset: () => {},
      setPersonPropertiesForFlags: () => {},
      resetPersonPropertiesForFlags: () => {},
      reloadFeatureFlags: () => {},
      capture: (event, properties) => captured.push({ event, properties: properties ?? {} }),
      register: () => {},
    },
  };
}

/** A panel whose content proves it is alive: clicking its button counts. */
function Clicky(props: { label: string }) {
  const [count, setCount] = createSignal(0);
  return (
    <button type="button" onClick={() => setCount((n) => n + 1)}>
      {props.label} {count()}
    </button>
  );
}

beforeEach(() => {
  vi.stubGlobal('location', { search: '?fault=chat', assign: vi.fn() });
  // The reporter dedupes per (panel, route, name, code) — tests repeat
  // those signatures, so each starts from a clean window.
  __resetErrorReportingForTests();
});

afterEach(() => {
  cleanup();
  setTelemetryRuntimeForTests(null);
  vi.unstubAllGlobals();
});

describe('PanelBoundary — one panel fails, the page lives', () => {
  it('collapses only the faulty panel; the sibling stays interactive', async () => {
    const { getByText, getByRole, queryByText } = render(() => (
      <div>
        <PanelBoundary name="chat" route="board">
          <Clicky label="chat panel" />
        </PanelBoundary>
        <PanelBoundary name="board" route="board">
          <Clicky label="board panel" />
        </PanelBoundary>
      </div>
    ));
    // The faulty panel swapped to its compact error face.
    await waitFor(() => expect(getByRole('alert')).toHaveTextContent(/Couldn.t load chat/));
    expect(queryByText(/chat panel/)).toBeNull();
    // The sibling panel still renders AND still takes clicks.
    expect(getByText(/board panel 0/)).toBeInTheDocument();
    fireEvent.click(getByText(/board panel 0/));
    await waitFor(() => expect(getByText(/board panel 1/)).toBeInTheDocument());
  });

  it('captures one $exception whose error_id is the ID the user sees', async () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const { getByText, getByRole, queryByText } = render(() => (
      <PanelBoundary name="chat" route="board">
        <p>chat content</p>
      </PanelBoundary>
    ));
    await waitFor(() => expect(getByRole('alert')).toBeInTheDocument());
    await waitFor(() => expect(captured.filter((c) => c.event === '$exception')).toHaveLength(1));
    // Details reveals the error ID…
    fireEvent.click(getByText('Details'));
    const shown = await waitFor(() => getByText(/Error ID:/));
    const id = (shown.textContent ?? '').replace('Error ID: ', '');
    expect(id).toMatch(/^[\da-f-]{36}$/);
    // …and the telemetry event carries the SAME id, plus the panel/route
    // pair and the code — never the message text.
    const [event] = captured.filter((c) => c.event === '$exception');
    expect(event.properties).toMatchObject({
      panel: 'chat',
      route: 'board',
      code: 'UNKNOWN',
      error_id: id,
    });
    expect(queryByText(/ui fault injection/)).toBeNull();
  });

  it('Retry re-mounts the panel once the fault is gone', async () => {
    const { getByText, getByRole, queryByRole } = render(() => (
      <PanelBoundary name="chat" route="board">
        <Clicky label="chat panel" />
      </PanelBoundary>
    ));
    await waitFor(() => expect(getByRole('alert')).toBeInTheDocument());
    // The fault param leaves the URL (as a navigation would drop it)…
    vi.stubGlobal('location', { search: '', assign: vi.fn() });
    fireEvent.click(getByText('Retry'));
    await waitFor(() => expect(queryByRole('alert')).toBeNull());
    expect(getByText(/chat panel 0/)).toBeInTheDocument();
  });

  it('shows the catalogue message and no Retry for NOT_FOUND', async () => {
    // A catalogue raise reaching the boundary: human copy, code, and
    // the catalogue's UI action (NOT_FOUND: don't offer retry).
    const { getByText, queryByText, getByRole } = render(() => (
      <PanelBoundary name="search" route="search">
        <Throwing error={new OrbitError('NOT_FOUND', 'No card matches that link')} />
      </PanelBoundary>
    ));
    await waitFor(() => expect(getByRole('alert')).toBeInTheDocument());
    expect(getByRole('alert')).toHaveTextContent('No card matches that link');
    expect(queryByText('Retry')).toBeNull();
    expect(getByText('Details')).toBeInTheDocument();
  });
});

/** A child that throws during render — the panel's read failed. */
function Throwing(props: { error: unknown }): JSX.Element {
  throw props.error;
}

it('says offline only when the device is', async () => {
  const Broken = (): JSX.Element => {
    throw new TypeError('Failed to fetch dynamically imported module: /assets/x.js');
  };
  const { getByText, queryByText } = render(() => (
    <PanelBoundary name="card-drawer" route="board">
      <Broken />
    </PanelBoundary>
  ));
  await waitFor(() => expect(getByText('Something went wrong.')).toBeTruthy());
  expect(queryByText("You're offline")).toBeNull();
});
