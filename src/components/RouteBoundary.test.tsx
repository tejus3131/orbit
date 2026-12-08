// RouteBoundary (card #118, tier 2): the branded page a route error
// renders — Retry / Go back / Copy error ID, with the catalogue variant
// preserved for NOT_FOUND and the AuthRequired redirect handled. The
// error ID shown matches the boundary's $exception event, as on the panel boundary.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';
import type { JSX } from '@solidjs/web';

import { RouteBoundary, routeNameOf } from './RouteBoundary';
import { AuthRequiredError } from '../lib/auth-required';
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

function Throwing(props: { error: unknown }): JSX.Element {
  throw props.error;
}

beforeEach(() => {
  // jsdom has no clipboard; the Copy affordance hides without one.
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  // The reporter dedupes per (source, route, name, code) — tests repeat
  // those signatures, so each starts from a clean window.
  __resetErrorReportingForTests();
});

afterEach(() => {
  cleanup();
  setTelemetryRuntimeForTests(null);
});

describe('RouteBoundary', () => {
  it('renders the branded 500 page with Retry, Go back and Copy error ID', async () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const { Router } = await import('../router');
    const { getByRole, getByText, queryByText } = render(() => (
      <Router>
        {() => (
          <RouteBoundary>
            <Throwing error={new Error('route exploded')} />
          </RouteBoundary>
        )}
      </Router>
    ));
    await waitFor(() =>
      expect(getByRole('heading', { name: /broke on our side/ })).toBeInTheDocument(),
    );
    expect(getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(getByRole('button', { name: 'Go back' })).toBeInTheDocument();
    // The error ID and its copy affordance…
    const idLine = getByText(/Error ID:/);
    const id = (idLine.textContent ?? '')
      .replace('Error ID:', '')
      .replace('· Copy error ID', '')
      .trim();
    expect(id).toMatch(/^[\da-f-]{36}$/);
    fireEvent.click(getByRole('button', { name: 'Copy error ID' }));
    await waitFor(() => expect(getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument());
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(id);
    // …matches the telemetry event.
    await waitFor(() => expect(captured.filter((c) => c.event === '$exception')).toHaveLength(1));
    const [event] = captured.filter((c) => c.event === '$exception');
    expect(event.properties).toMatchObject({ panel: 'route', code: 'UNKNOWN', error_id: id });
    // The raw message never reaches the page.
    expect(queryByText(/route exploded/)).toBeNull();
  });

  it('keeps the catalogue variant for NOT_FOUND (the 404 page)', async () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const { Router } = await import('../router');
    const { getByRole } = render(() => (
      <Router>
        {() => (
          <RouteBoundary>
            <Throwing error={new OrbitError('NOT_FOUND', 'no such board')} />
          </RouteBoundary>
        )}
      </Router>
    ));
    await waitFor(() =>
      expect(getByRole('heading', { name: /Page not found/ })).toBeInTheDocument(),
    );
    await waitFor(() => {
      const [event] = captured.filter((c) => c.event === '$exception');
      expect(event?.properties).toMatchObject({ panel: 'route', code: 'NOT_FOUND' });
    });
  });

  it('reports AuthRequired and renders the sign-in page (the redirect rides on top)', async () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const { Router } = await import('../router');
    const { getByRole } = render(() => (
      <Router>
        {() => (
          <RouteBoundary>
            <Throwing error={new AuthRequiredError()} />
          </RouteBoundary>
        )}
      </Router>
    ));
    await waitFor(() =>
      expect(getByRole('heading', { name: /Sign in to continue/ })).toBeInTheDocument(),
    );
    await waitFor(() => {
      const [event] = captured.filter((c) => c.event === '$exception');
      expect(event?.properties).toMatchObject({ panel: 'route', code: 'AUTH_REQUIRED' });
    });
  });
});

describe('routeNameOf — the stable telemetry route names', () => {
  it('maps raw paths to the perf-mark vocabulary, ids never leak', () => {
    expect(routeNameOf('/')).toBe('landing');
    expect(routeNameOf('/home')).toBe('home');
    expect(routeNameOf('/b/1f0e5c3a-0c76-4b8f-9f9e-1a2b3c4d5e6f')).toBe('board');
    expect(routeNameOf('/w/1f0e5c3a-0c76-4b8f-9f9e-1a2b3c4d5e6f/people')).toBe('members');
    expect(routeNameOf('/search')).toBe('search');
    expect(routeNameOf('/home/security')).toBe('profile');
    expect(routeNameOf('/u/1f0e5c3a-0c76-4b8f-9f9e-1a2b3c4d5e6f')).toBe('profile-view');
    expect(routeNameOf('/sign-in')).toBe('other');
  });
});
