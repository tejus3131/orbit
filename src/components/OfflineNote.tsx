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
      class="rounded-orb-sm bg-orb-bg-1 px-orb-3 py-orb-2 text-center text-orb-sm text-orb-text-2"
    >
      You’re offline. You can read, and {props.what} is back when you reconnect.
    </p>
  );
}

export function OfflineNote(props: { label?: string }) {
  const offline = useOffline();
  return (
    <Show when={offline()}>
      <span role="status" class="text-orb-sm text-orb-text-2">
        {props.label ?? 'Offline — needs a connection'}
      </span>
    </Show>
  );
}
