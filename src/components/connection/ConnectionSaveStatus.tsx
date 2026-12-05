// Extracted from the connection route (card #137): the save feedback —
// the quiet status line and the inline error with its Retry button
// (the retry re-saves whichever field failed last; that lives in the
// route's autosave hook). Render-only: props in, events out.
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';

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
          <p class="mt-3 text-xs text-neutral-400">{props.status}</p>
        </Show>
        <Show when={props.error}>
          <p
            role="alert"
            class="mt-3 flex items-center justify-between gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
          >
            <span>{props.error}</span>
            <button
              type="button"
              onClick={() => props.onRetry()}
              class="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-semibold dark:border-red-800"
            >
              Retry
            </button>
          </p>
        </Show>
      </>
    </PanelBoundary>
  );
}
