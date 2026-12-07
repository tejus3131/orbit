// Extracted from the team route (card #137): the decommissioned-team
// banner — old @mentions still resolve here, nothing works, and a
// workspace admin can reinstate. Render-only: the reinstate op stays
// with the route (props in, events out).
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { useOffline } from '../../lib/use-offline';

export function DecommissionedBanner(props: { isAdmin: () => boolean; onReinstate: () => void }) {
  const offline = useOffline();
  // L5 rule 7 (card #118): the notice sits in its own panel boundary.
  return (
    <PanelBoundary name="decommissioned" route="team">
      <div class="mt-6 rounded-2xl border border-dashed border-neutral-300 p-4 dark:border-neutral-700">
        <p class="text-sm font-semibold text-neutral-500 dark:text-neutral-400">
          🗄️ This team is decommissioned
        </p>
        <p class="mt-1 text-xs text-neutral-400">
          Old @mentions keep naming it, but it has no members and no board access. Reinstating
          brings the name back — people and access are granted fresh.
        </p>
        <Show when={props.isAdmin()}>
          <button
            type="button"
            disabled={offline()}
            class="mt-3 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-600 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-400"
            onClick={() => props.onReinstate()}
          >
            Reinstate team
          </button>
        </Show>
      </div>
    </PanelBoundary>
  );
}
