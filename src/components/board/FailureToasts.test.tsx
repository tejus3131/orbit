// FailureToasts' retry offer is code-aware (#120): the catalogue lets
// the toast tell a refusal the server will repeat (READ_ONLY, FORBIDDEN,
// …) from a failure retrying can fix (network, RATE_LIMITED). The
// message line itself is the DB's human text — pinned in
// errors/catalogue.test.tsx; this pins the affordance.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/testing-library';

import { FailureToasts } from './FailureToasts';
import type { ErrorCode } from '../../lib/errors/catalogue';

const harness = (failures: { id: string; kind: string; error?: string; code?: ErrorCode }[]) => {
  const onRetry = vi.fn();
  const onDismiss = vi.fn();
  const utils = render(() => (
    <FailureToasts failures={failures} onRetry={onRetry} onDismiss={onDismiss} />
  ));
  return { ...utils, onRetry, onDismiss };
};

describe('FailureToasts', () => {
  it('shows the op label and the human message', () => {
    const { queryByText } = harness([
      {
        id: 'op1',
        kind: 'resolveCard',
        error: 'this card is resolved — unresolve it first',
        code: 'PRECONDITION',
      },
    ]);
    expect(queryByText('Couldn’t resolve that card')).not.toBeNull();
    expect(queryByText('this card is resolved — unresolve it first')).not.toBeNull();
  });

  it('offers retry for an unknown failure — network and timeout retry', () => {
    const { queryByText } = harness([{ id: 'op1', kind: 'moveCard', error: 'Timed out' }]);
    expect(queryByText('Retry')).not.toBeNull();
  });

  it('offers retry for the one retryable code', () => {
    const { queryByText } = harness([
      {
        id: 'op1',
        kind: 'addCard',
        error: 'Too many requests — try again in a moment',
        code: 'RATE_LIMITED',
      },
    ]);
    expect(queryByText('Retry')).not.toBeNull();
  });

  it('hides retry for a refusal the server will repeat, keeps dismiss', () => {
    const { queryByText, getByTitle, onRetry, onDismiss } = harness([
      {
        id: 'op1',
        kind: 'updateCard',
        error: 'Card: read-only — you only have VIEW access to this board.',
        code: 'READ_ONLY',
      },
    ]);
    expect(queryByText('Retry')).toBeNull();
    getByTitle('Dismiss').click();
    expect(onRetry).not.toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledWith('op1');
  });
});
