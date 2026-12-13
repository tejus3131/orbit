// Extracted from the connection route (card #137): the save feedback —
// the quiet status line and the inline error with its Retry button
// (the retry re-saves whichever field failed last; that lives in the
// route's autosave hook). Render-only: props in, events out.
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { Button } from '../ui/Button';

export function ConnectionSaveStatus(props: {
  status: string | null;
  error: string | null;
  onRetry: () => void;
}) {
  // L5 rule 7 (card #118): the save feedback sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="save-status" route="connection">
      <>
        <Show when={props.status}>
          <p role="status" class="mt-orb-3 text-orb-sm text-orb-text-3">
            {props.status}
          </p>
        </Show>
        <Show when={props.error}>
          <p
            role="alert"
            class="mt-orb-3 flex items-center justify-between gap-orb-3 rounded-orb-md bg-orb-danger-tint p-orb-3 text-orb-md"
          >
            <span>{props.error}</span>
            <Button variant="secondary" size="sm" onClick={() => props.onRetry()}>
              Retry
            </Button>
          </p>
        </Show>
      </>
    </PanelBoundary>
  );
}
