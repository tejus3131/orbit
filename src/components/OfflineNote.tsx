// The "disabled, and why" half of card #255: one shared note rendered
// beside controls that need the server while the app is offline. The
// control itself is disabled by its wiring site
// (`disabled={offline() || …}` from lib/use-offline); this note is the
// REASON, visible without a tooltip — the rule is that offline nothing
// looks broken and nothing that can't be done stays silent.
import { Show } from 'solid-js';

import { useOffline } from '../lib/use-offline';

/** Where a composer would be: offline is read-only, said before anyone
 *  starts typing. */
export function OfflineComposer(props: { what: string }) {
  return (
    <p
      role="status"
      class="rounded-lg border border-dashed border-neutral-300 bg-neutral-100 px-3 py-2 text-center text-xs text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
    >
      You’re offline. You can read, and {props.what} is back when you reconnect.
    </p>
  );
}

export function OfflineNote(props: { label?: string }) {
  const offline = useOffline();
  return (
    <Show when={offline()}>
      <span role="status" class="text-xs text-neutral-400 dark:text-neutral-500">
        {props.label ?? 'Offline — needs a connection'}
      </span>
    </Show>
  );
}
