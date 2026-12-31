// The app-level offline toast (card #255): ONE quiet surface for
// "can't do this right now, and why" moments that fire outside a board
// (the board route owns its own failure toasts). The only message it
// carries today is the uncached board open — "You're offline — can't
// open this board" — so a client-side navigation lands as a calm note
// instead of a page that looks broken. Module-level state keeps the
// App.tsx wiring one line.
import { Show, createSignal, onCleanup } from 'solid-js';

import { connectivity } from '../lib/offline-state';

const [toast, setToast] = createSignal<string | null>(null);
let dismissTimer: ReturnType<typeof setTimeout> | undefined;

/** Show one quiet offline note; the latest call wins. Auto-dismisses. */
export function showOfflineToast(message: string): void {
  setToast(message);
  clearTimeout(dismissTimer);
  dismissTimer = setTimeout(() => setToast(null), 5_000);
}

/** Offline is read-only: true, with the reason on screen, when a change
 *  must not be started. A change already on its way when the connection
 *  dropped is not asked: the outbox keeps it. */
export function refusedOffline(): boolean {
  if (connectivity() !== 'offline') return false;
  showOfflineToast("You're offline — you can read, but not change anything yet");
  return true;
}

export function OfflineToast() {
  onCleanup(() => clearTimeout(dismissTimer));
  return (
    <Show when={toast()}>
      {(message) => (
        <div
          role="status"
          aria-live="polite"
          class="fixed bottom-orb-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-orb-md border border-orb-line bg-orb-surface-2 px-orb-4 py-orb-3 text-orb-md text-orb-text shadow-orb-2"
        >
          {message()}
        </div>
      )}
    </Show>
  );
}
