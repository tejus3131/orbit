// The signed-out faces' network gate: while the combined connectivity
// verdict (card #147's tracker — browser claim + realtime socket +
// heartbeat) says offline, a null `me` cannot be told from "signed out".
// An offline reload serves the user-agnostic shell (sw.ts precaches it
// rendered signed-out), and a fetch that never reached the server
// answers nothing at all — so inviting a sign-in the network cannot
// complete is a lie about the session. Show the offline status page
// (with Retry) instead, and restore the caller's signed-out face when
// the network returns. Purely presentational: the session query
// revalidates on its own once requests can answer.
import { Show, createSignal, onCleanup } from 'solid-js';
import type { ParentProps } from 'solid-js';

import { connectivity, onConnectivityChange } from '../lib/offline-state';
import { StatusPage } from './StatusPage';

export function OfflineFallback(props: ParentProps) {
  const [offline, setOffline] = createSignal(connectivity() === 'offline');
  onCleanup(onConnectivityChange(() => setOffline(connectivity() === 'offline')));
  return (
    <Show when={offline()} fallback={props.children}>
      <StatusPage variant="offline" />
    </Show>
  );
}
