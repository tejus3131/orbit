// Extracted from the connection route (card #137): the page header —
// the eyebrow, the name with its autosaving input, and the
// created/last-used line. Render-only: the name signal and its
// debounced save stay with the route's autosave hook (props in, events
// out). The eyebrow and name show while the detail is still loading;
// the timestamps and the input wait for the loaded row, exactly as the
// route's `Show when={connection()}` did.
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { CONTROL } from '../ui/styles';
import type { Connection } from './connection-detail';

export function ConnectionHeader(props: {
  name: string;
  /** The loaded detail row — null while the load is in flight. */
  connection: Connection | null | undefined;
  offline: boolean;
  onNameInput: (value: string) => void;
}) {
  // L5 rule 7 (card #118): the header sits in its own panel boundary.
  return (
    <PanelBoundary name="connection" route="connection">
      <>
        <p class="text-orb-sm text-orb-text-3">Agent connection</p>
        <h1 class="text-orb-xl font-semibold break-words">{props.name || 'Connection'}</h1>
        <Show when={props.connection} keyed>
          {(row) => (
            <>
              <p class="mt-orb-1 text-orb-sm text-orb-text-3">
                Created {new Date(row.created_at).toLocaleDateString()} ·{' '}
                <Show when={row.last_used_at} fallback="never used">
                  {(lastUsed) => `last used ${new Date(lastUsed()).toLocaleString()}`}
                </Show>
              </p>

              <label class="mt-orb-4 block">
                <span class="mb-1 block text-orb-md font-medium">Connection name</span>
                <div class="flex items-center gap-2">
                  <input
                    type="text"
                    value={props.name}
                    maxlength="80"
                    disabled={props.offline}
                    onInput={(event) => props.onNameInput(event.currentTarget.value)}
                    data-orb=""
                    class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2']}
                  />
                </div>
                <OfflineNote />
              </label>
            </>
          )}
        </Show>
      </>
    </PanelBoundary>
  );
}
