// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { For, Show } from 'solid-js';

import { opReason, opSummary, retryCanHelp } from '../../lib/op-failures';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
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
    <div class="fixed inset-x-orb-4 bottom-orb-4 z-(--orb-z-toast) ml-auto flex max-w-sm flex-col gap-orb-2">
      <For each={props.failures}>
        {(failure) => (
          <div class="flex items-start gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-3 text-orb-md text-orb-text shadow-orb-2">
            <span class="mt-0.5 text-orb-danger">
              <Icon name="warning-circle" />
            </span>
            <div class="min-w-0 flex-1">
              <p class="font-medium break-words">Couldn’t {opSummary(failure)}</p>
              <p class="text-orb-sm text-orb-text-2">{opReason(failure, props.kept)}</p>
            </div>
            <Show when={retryCanHelp(failure)}>
              <Button variant="secondary" size="sm" onClick={() => props.onRetry(failure.id)}>
                Retry
              </Button>
            </Show>
            <IconButton
              icon="x"
              size="sm"
              label="Dismiss"
              title="Dismiss"
              onClick={() => props.onDismiss(failure.id)}
            />
          </div>
        )}
      </For>
    </div>
  );
}
