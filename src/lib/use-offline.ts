// The reactive half of the offline screens (card #255): the app-wide
// connectivity verdict as a Solid read. The verdict itself lives in
// offline-state.ts (card #147) — this file only makes it reactive, so
// a control that disables offline re-enables the frame the heartbeat
// says the network is back.
//
// The gate is the hard `offline` verdict only: `degraded` (lie-fi
// caught) keeps controls enabled — the outbox and the failures tray own
// write failures there, and the user's rule is that what CAN be tried,
// can.
import { createSignal, onCleanup } from 'solid-js';

import { connectivity, onConnectivityChange, type Connectivity } from './offline-state';

/** The combined connectivity verdict, as a reactive read. */
export function useConnectivity(): () => Connectivity {
  const [state, setState] = createSignal<Connectivity>(connectivity());
  onCleanup(onConnectivityChange(() => setState(connectivity())));
  return state;
}

/** True while the app is hard-offline: the verdict that disables
 *  server-bound controls and gates uncached detail opens. Reactive —
 *  flips back the moment connectivity returns. */
export function useOffline(): () => boolean {
  const status = useConnectivity();
  return () => status() === 'offline';
}
