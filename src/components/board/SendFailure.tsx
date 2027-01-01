// A message that could not be sent: said where it was written, with a way to
// try again. Without this it would only disappear.
import { Show } from 'solid-js';

import { opReason, retryCanHelp } from '../../lib/op-failures';
import type { PendingOp } from '../../lib/sync';

export function SendFailure(props: {
  engine: {
    failed: () => PendingOp[];
    retry: (id: string) => void;
    dismiss: (id: string) => void;
  };
}) {
  return (
    <Show when={props.engine.failed()[0]}>
      {(op) => (
        <p
          role="alert"
          class="mb-orb-2 flex items-center gap-orb-2 rounded-orb-sm bg-orb-danger-tint px-orb-3 py-orb-2 text-orb-sm text-orb-danger"
        >
          <span class="min-w-0 flex-1">
            Couldn’t {op().summary ?? 'save that'}. {opReason(op(), false)}
          </span>
          <Show when={retryCanHelp(op())}>
            <button
              type="button"
              class="font-semibold underline"
              onClick={() => props.engine.retry(op().id)}
            >
              Retry
            </button>
          </Show>
          <button
            type="button"
            class="font-semibold underline"
            onClick={() => props.engine.dismiss(op().id)}
          >
            Dismiss
          </button>
        </p>
      )}
    </Show>
  );
}
