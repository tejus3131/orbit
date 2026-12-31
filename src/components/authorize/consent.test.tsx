// The end of a consent request (journeys: G2): the form is gone the moment it
// is answered, whether the app opens a page, opens a desktop app over the
// browser, or never answers; and it does not come back on a refresh.
import { cleanup, fireEvent, render } from '@solidjs/testing-library';
import { flush, Show } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ConsentOutcome } from './ConsentOutcome';
import { createConsent, SHOW_ALLOWED_MS, STILL_HERE_MS } from './createConsent';

const CALLBACK = 'claude://claude.ai/callback?code=mcp_1';

function Page(props: { approve: () => Promise<{ redirectTo: string }>; go: (to: string) => void }) {
  const consent = createConsent({
    request: () => 'challenge-1',
    approve: () => props.approve(),
    go: (to) => props.go(to),
  });
  return (
    <Show
      when={consent.phase()}
      fallback={
        <>
          <p>{consent.error()}</p>
          <button onClick={() => void consent.allow()}>Allow</button>
          <button onClick={consent.deny}>Deny</button>
        </>
      }
    >
      {(phase) => <ConsentOutcome phase={phase()} app="Claude" returnTo={consent.returnTo()} />}
    </Show>
  );
}

const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
  flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('says it is allowed before the app is called, and stays finished when no page follows', async () => {
  const go = vi.fn();
  const { getByRole, queryByRole } = render(() => (
    <Page approve={() => Promise.resolve({ redirectTo: CALLBACK })} go={go} />
  ));
  fireEvent.click(getByRole('button', { name: 'Allow' }));
  await settle();
  expect(getByRole('heading').textContent).toBe('Access allowed');
  expect(go).not.toHaveBeenCalled();
  expect(queryByRole('link', { name: 'Open Claude' })).toBeNull();

  await settle(SHOW_ALLOWED_MS);
  expect(go).toHaveBeenCalledExactlyOnceWith(CALLBACK);

  await settle(STILL_HERE_MS);
  expect(getByRole('link', { name: 'Open Claude' })).toHaveAttribute('href', CALLBACK);
  expect(queryByRole('button', { name: 'Allow' })).toBeNull();
});

it('a refused approval brings the form back with the reason', async () => {
  const go = vi.fn();
  const { getByRole, getByText } = render(() => (
    <Page approve={() => Promise.reject(new Error('You need to sign in first'))} go={go} />
  ));
  fireEvent.click(getByRole('button', { name: 'Allow' }));
  await settle();
  expect(getByText('You need to sign in first')).toBeInTheDocument();
  expect(getByRole('button', { name: 'Allow' })).toBeInTheDocument();
  await settle(SHOW_ALLOWED_MS);
  expect(go).not.toHaveBeenCalled();
});

it('denying is final and calls nobody', async () => {
  const approve = vi.fn();
  const go = vi.fn();
  const { getByRole } = render(() => <Page approve={approve} go={go} />);
  fireEvent.click(getByRole('button', { name: 'Deny' }));
  await settle(SHOW_ALLOWED_MS + STILL_HERE_MS);
  expect(getByRole('heading').textContent).toBe('Nothing was shared');
  expect(approve).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
});

it('a refresh after an answer does not ask again, and the code is not kept', async () => {
  const page = () => (
    <Page approve={() => Promise.resolve({ redirectTo: CALLBACK })} go={() => undefined} />
  );
  const first = render(page);
  fireEvent.click(first.getByRole('button', { name: 'Allow' }));
  await settle();
  first.unmount();
  expect(JSON.stringify({ ...sessionStorage })).not.toContain('mcp_1');

  const again = render(page);
  await settle();
  expect(again.getByRole('heading').textContent).toBe('You already answered this request');
  expect(again.queryByRole('link', { name: 'Open Claude' })).toBeNull();
});
