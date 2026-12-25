// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { For, Show } from 'solid-js';

import { opReason, opSummary, retryCanHelp } from '../../lib/op-failures';
import type { PendingOp } from '../../lib/sync';

/** Bottom-right stack of failed writes — the engine's error surface.
 *  Each toast says exactly WHAT didn't happen (#121): the op's
 *  enqueue-time summary names the entity and the action ("Couldn't
 *  rename card #12 “Fix login” → “Fix sign-in”"), with Retry
 *  (re-enqueue the same op) and Dismiss (the reverted state stays).
 *  The reason line is the catalogue's human text — never a raw
 *  provider/database message (docs/standards/errors.md). Retry shows
 *  only when it can help: an unknown failure (network, timeout) or a
 *  retryable code; a refusal the server will repeat (FORBIDDEN,
 *  READ_ONLY, …) shows the reason and only the dismiss affordance. */
export function FailureToasts(props: {
  failures: PendingOp[];
  /** #251 — true when the engine's ops are durably queued (the board
   *  and dashboard engines): a session refusal then truthfully
   *  promises the re-send after sign-in. */
  kept: boolean;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  return (
    <div class="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
      <For each={props.failures}>
        {(failure) => (
          <div class="flex items-start gap-3 rounded-xl border border-red-200 bg-white p-3 text-sm shadow-lg dark:border-red-900 dark:bg-neutral-900">
            <div class="flex-1">
              <p class="font-medium">Couldn’t {opSummary(failure)}</p>
              <p class="mt-0.5 text-xs text-neutral-400">{opReason(failure, props.kept)}</p>
            </div>
            <Show when={retryCanHelp(failure)}>
              <button
                type="button"
                class="rounded-md bg-orb-accent px-2 py-1 text-xs font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
                onClick={() => props.onRetry(failure.id)}
              >
                Retry
              </button>
            </Show>
            <button
              type="button"
              class="rounded-md px-1.5 py-1 text-xs text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              title="Dismiss"
              onClick={() => props.onDismiss(failure.id)}
            >
              ×
            </button>
          </div>
        )}
      </For>
    </div>
  );
}
