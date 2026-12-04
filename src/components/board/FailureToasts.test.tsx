// FailureToasts (#121): each toast names exactly what didn't happen (the
// op's enqueue-time summary) and why (the catalogue's human text — never
// a raw provider message). The retry offer is code-aware (#120): the
// catalogue tells a refusal the server will repeat (READ_ONLY,
// FORBIDDEN, …) from a failure retrying can fix (network, RATE_LIMITED).
// This pins the affordance; the summary builders themselves are pinned
// in op-failures.test.tsx.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/testing-library';

import { FailureToasts } from './FailureToasts';
import type { PendingOp } from '../../lib/sync';

const op = (over: Partial<PendingOp>): PendingOp => ({
  id: 'op1',
  kind: 'update-card',
  guards: [],
  tempIds: [],
  status: 'failed',
  at: 0,
  ...over,
});

const harness = (failures: PendingOp[], kept = true) => {
  const onRetry = vi.fn();
  const onDismiss = vi.fn();
  const utils = render(() => (
    <FailureToasts failures={failures} kept={kept} onRetry={onRetry} onDismiss={onDismiss} />
  ));
  return { ...utils, onRetry, onDismiss };
};

describe('FailureToasts', () => {
  it('names the entity and the action from the op’s summary', () => {
    const { queryByText } = harness([
      op({
        kind: 'update-card',
        summary: 'rename card #12 “Fix login” → “Fix sign-in”',
        error: 'this card is resolved — unresolve it first',
        code: 'PRECONDITION',
      }),
    ]);
    expect(queryByText('Couldn’t rename card #12 “Fix login” → “Fix sign-in”')).not.toBeNull();
    expect(queryByText('this card is resolved — unresolve it first')).not.toBeNull();
  });

  it('falls back to generic copy when the op carried no summary', () => {
    const { queryByText } = harness([op({ kind: 'move-card', error: 'Timed out' })]);
    expect(queryByText('Couldn’t save that change')).not.toBeNull();
  });

  it('never shows a raw non-catalogue message — the generic reason instead', () => {
    const { queryByText } = harness([
      op({ kind: 'move-card', error: 'relation "cards" does not exist' }),
    ]);
    expect(queryByText(/relation "cards"/)).toBeNull();
    expect(queryByText('Something went wrong — the change was not saved')).not.toBeNull();
  });

  it('offers retry for an unknown failure — network and timeout retry', () => {
    const { queryByText } = harness([op({ kind: 'move-card', error: 'Timed out' })]);
    expect(queryByText('Retry')).not.toBeNull();
  });

  it('offers retry for the one retryable code', () => {
    const { queryByText } = harness([
      op({
        kind: 'create-card',
        summary: 'add card “Fix login” to “To do”',
        error: 'Too many requests — try again in a moment',
        code: 'RATE_LIMITED',
      }),
    ]);
    expect(queryByText('Retry')).not.toBeNull();
  });

  it('hides retry for a refusal the server will repeat, keeps dismiss', () => {
    const { queryByText, getByTitle, onRetry, onDismiss } = harness([
      op({
        kind: 'update-card',
        summary: 'save card #3 “Fix login”',
        error: 'Card: read-only — you only have VIEW access to this board.',
        code: 'READ_ONLY',
      }),
    ]);
    expect(queryByText('Retry')).toBeNull();
    getByTitle('Dismiss').click();
    expect(onRetry).not.toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledWith('op1');
  });

  // #251 — a session refusal on a queued engine (this toast serves the
  // board and dashboard engines, whose records wait for the sign-in
  // round trip): the copy promises the kept write, and no Retry — a
  // re-send can never succeed signed out.
  it('a session refusal promises the kept write and offers no retry (#251)', () => {
    const { queryByText } = harness([
      op({ kind: 'update-card', summary: 'rename card #12 “Fix login”', error: 'Sign in first' }),
    ]);
    expect(queryByText('Sign in first — the change will save when you’re back')).not.toBeNull();
    expect(queryByText('Retry')).toBeNull();
  });

  it('an online-only engine’s session refusal says the change was not saved (#251)', () => {
    const { queryByText } = harness(
      [op({ kind: 'update-card', summary: 'rename card #12 “Fix login”', error: 'Sign in first' })],
      false,
    );
    expect(queryByText('Sign in first — the change was not saved')).not.toBeNull();
    expect(queryByText('Retry')).toBeNull();
  });
});
