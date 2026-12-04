// The offline predownload's mount (#259): session-gated app chrome.
// The session is read ONLY inside this mount — inside a createEffect
// compute, under the app's own <Loading> — never in App's render body
// (a render-body read rebuilds the whole app tree). The effect owns
// the run: an account switch stops the previous user's run at once, so
// nothing it still has in flight can land in the new scope; a sign-out
// unmounts this mount and stops it the same way.
import { createEffect, onCleanup } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { schedulePredownload } from '../lib/offline-predownload';

export function OfflinePredownload(props: { me: () => MeProfile | null }) {
  let stop: (() => void) | undefined;
  createEffect(
    () => props.me()?.id ?? '',
    (id) => {
      // The previous user's run stops first — its next gate check
      // refuses every fetch and every write from here on.
      stop?.();
      stop = id ? schedulePredownload(id) : undefined;
    },
  );
  onCleanup(() => stop?.());
  return null;
}
