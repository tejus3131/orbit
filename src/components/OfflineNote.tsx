// The "disabled, and why" half of card #255: one shared note rendered
// beside controls that need the server while the app is offline. The
// control itself is disabled by its wiring site
// (`disabled={offline() || …}` from lib/use-offline); this note is the
// REASON, visible without a tooltip — the rule is that offline nothing
// looks broken and nothing that can't be done stays silent.
import { Show } from 'solid-js';

import { useOffline } from '../lib/use-offline';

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
