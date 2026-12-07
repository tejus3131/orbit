// The failures tray (#121, #145): the per-op affordances. Each line
// retries THROUGH the tray API to its owning engine — never a global
// retry — and dismisses the same way; a session refusal offers the Sign
// in way out (#251), never a dead-end Retry. The stale-entry lifecycle
// (the engine's route unmounting) is pinned at the API level in
// op-failures.test.tsx; this pins the tray's wiring of it.
import { describe, expect, it, vi } from 'vitest';
import { render, within, fireEvent } from '@solidjs/testing-library';
import { createSignal, flush } from 'solid-js';

vi.mock('@solidjs/router', () => ({ useLocation: () => ({ pathname: '/b/1', search: '' }) }));

import { OpFailuresTray } from './OpFailuresTray';
import { createOpFailures, OpFailuresProvider } from '../lib/op-failures';
import type { PendingOp } from '../lib/sync';

const op = (over: Partial<PendingOp>): PendingOp => ({
  id: 'op1',
  kind: 'update-card',
  guards: [],
  tempIds: [],
  status: 'failed',
  at: 0,
  ...over,
});

const Harness = (props: {
  api: ReturnType<typeof createOpFailures>;
  engine: { failed: () => PendingOp[]; retry: (id: string) => void; dismiss: (id: string) => void };
}) => {
  // track must run in a reactive owner — a harness component is one.
  props.api.track(props.engine, 'Board');
  return (
    <OpFailuresProvider api={props.api}>
      <OpFailuresTray />
    </OpFailuresProvider>
  );
};

const harness = (ops: PendingOp[], kept = true) => {
  const [failed, setFailed] = createSignal<PendingOp[]>(ops);
  const api = createOpFailures();
  const onRetry = vi.fn();
  const onDismiss = vi.fn();
  const utils = render(() => (
    <Harness api={api} engine={{ failed, retry: onRetry, dismiss: onDismiss }} />
  ));
  flush(); // the tracking effect adds the failures to the tray's store
  // The panel starts closed; the badge toggles it (its own affordance).
  fireEvent.click(utils.getByTitle('Changes that didn’t save'));
  flush();
  return { ...utils, api, onRetry, onDismiss, setFailed };
};

const rowOf = (utils: ReturnType<typeof render>, summary: string) =>
  within(utils.getByText(summary).closest('li') as HTMLLIElement);

describe('OpFailuresTray', () => {
  it('offers Retry and Dismiss per failed op, and Retry routes to the owning engine', () => {
    const utils = harness([
      op({ id: 'op1', summary: 'rename card #12', error: 'Timed out' }),
      op({ id: 'op2', summary: 'move card #13', error: 'Timed out' }),
    ]);
    const row = rowOf(utils, 'Couldn’t rename card #12');
    row.getByText('Retry').click();
    expect(utils.onRetry).toHaveBeenCalledExactlyOnceWith('op1');
    row.getByText('Dismiss').click();
    expect(utils.onDismiss).toHaveBeenCalledExactlyOnceWith('op1');
  });

  it('the badge counts the unresolved failures and opens the panel', () => {
    const utils = harness([
      op({ id: 'op1', summary: 'rename card #12', error: 'Timed out' }),
      op({ id: 'op2', summary: 'move card #13', error: 'Timed out' }),
    ]);
    expect(utils.getByLabelText('Unsaved changes: 2')).not.toBeNull();
  });

  it('a session refusal offers Sign in, not a dead-end Retry (#251)', () => {
    const utils = harness(
      [op({ id: 'op1', summary: 'rename card #12', error: 'Sign in first' })],
      true,
    );
    const row = rowOf(utils, 'Couldn’t rename card #12');
    expect(row.queryByText('Retry')).toBeNull();
    expect(row.queryByText('Sign in')).not.toBeNull();
  });
});
