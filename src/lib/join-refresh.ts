// #251 — the missed-echo window. A live connection reads its snapshot,
// then completes its realtime handshake; a write landing between the two
// is invisible to that connection forever (the echo fired before the
// channel was live), and the view's next durable word is the poll —
// POLL_MS away. The returning board that missed its own kept record's
// ACK (another page of the same profile sent it during the sign-in
// ceremony, or the send raced the return load) shows the change late or
// sits on a stuck sync chip until then.
//
// The close is one revision-gated refresh shortly after the wire first
// delivers: by then any write that landed inside the window is durable,
// the engine's refresh is cheap when nothing changed (one cursor query),
// and the fold retires an op whose echo was lost in the same pass. The
// delay mirrors the engine's own post-ACK echo grace (ECHO_GRACE_MS): a
// write ACK'd mid-connection deserves the same safety net at the join.
// Fires on every (re)join — a reconnect re-opens the same window — and
// re-arms per key.
import { createEffect, onCleanup } from 'solid-js';

/** How long after the wire's first value the refresh waits: comfortably
 *  past a connect-time ACK racing the handshake, cheap when idle. */
const JOIN_GRACE_MS = 2_500;

/**
 * Call `refresh` once each time the live wire for `key` rises to
 * 'connected' — the first value of a mount or a reconnect — after a
 * short grace. Stays quiet while the wire holds 'connected' (no refresh
 * storms) and on other states (nothing new has arrived).
 */
export function refreshOnJoin(
  status: () => string,
  key: () => string,
  refresh: () => Promise<void>,
): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  createEffect(
    () => ({ wire: status(), id: key() }),
    ({ wire, id }, prev) => {
      if (!id || wire !== 'connected') return;
      // Only the rising edge: a held 'connected' means the window is
      // already covered by the armed (or fired) refresh.
      if (prev && prev.id === id && prev.wire === 'connected') return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void refresh().catch(() => {});
      }, JOIN_GRACE_MS);
    },
  );
  onCleanup(() => clearTimeout(timer));
}
