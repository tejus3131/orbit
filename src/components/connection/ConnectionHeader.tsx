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
        <p class="text-xs font-semibold uppercase tracking-wider text-indigo-500">MCP connection</p>
        <h1 class="mt-1 text-2xl font-bold tracking-tight">{props.name || 'Connection'}</h1>
        <Show when={props.connection} keyed>
          {(row) => (
            <>
              <p class="mt-1 text-xs text-neutral-400">
                Created {new Date(row.created_at).toLocaleDateString()} ·{' '}
                <Show when={row.last_used_at} fallback="never used">
                  {(lastUsed) => `last used ${new Date(lastUsed()).toLocaleString()}`}
                </Show>
              </p>

              <label class="mt-6 block">
                <span class="mb-1 block text-sm font-medium">Connection name</span>
                <div class="flex items-center gap-2">
                  <input
                    type="text"
                    value={props.name}
                    maxlength="80"
                    disabled={props.offline}
                    onInput={(event) => props.onNameInput(event.currentTarget.value)}
                    class="w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900"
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
