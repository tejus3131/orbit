// A titled block of Home and the workspace overview. A part that fails says so
// with Retry; the rest of the page keeps working.
import type { JSX } from '@solidjs/web';
import { Show, createEffect, createSignal } from 'solid-js';

import { isAuthRequired } from '../../lib/auth-required';
import { signInHref } from '../../lib/next-path';
import { useOffline } from '../../lib/use-offline';
import { ErrorState } from '../ui/States';

export function Block(props: { title: string; children: JSX.Element }) {
  return (
    <section class="mt-8" aria-label={props.title}>
      <h2 class="mb-2 text-orb-lg font-semibold text-orb-text">{props.title}</h2>
      {props.children}
    </section>
  );
}

/** One read for a block: null while loading, 'failed' when it did not
 *  answer. It runs again when the key changes and when the connection is
 *  back. */
export function createBlockRead<T>(key: () => string, read: (key: string) => Promise<T>) {
  const offline = useOffline();
  const [value, setValue] = createSignal<{ data: T } | 'failed' | null>(null);
  let latest = 0;
  let shownKey: string | null = null;
  const load = (current: string) => {
    const turn = ++latest;
    // Another key's answer must not stand in for this one while it loads.
    if (shownKey !== current) setValue(null);
    shownKey = current;
    void read(current)
      .then((data) => {
        if (turn === latest) setValue(() => ({ data }));
      })
      .catch((cause: unknown) => {
        // A session that died since the app loaded: go and sign in, as the
        // boards and boundaries do. Retry could only fail again.
        if (isAuthRequired(cause)) {
          window.location.assign(signInHref(window.location.pathname + window.location.search));
          return;
        }
        if (turn === latest) setValue('failed');
      });
  };
  createEffect(
    () => [key(), offline()] as const,
    ([current]) => load(current),
  );
  return {
    data: (): T | null => {
      const state = value();
      return state && state !== 'failed' ? state.data : null;
    },
    failed: () => value() === 'failed',
    /** The read has answered, whatever it answered. */
    settled: () => value() !== null,
    retry: () => load(key()),
  };
}

export function BlockFailure(props: { when: boolean; what: string; onRetry: () => void }) {
  // Offline is not a failure: the page's own note says why parts are missing.
  const offline = useOffline();
  return (
    <Show when={props.when && !offline()}>
      <ErrorState
        title={`Couldn't load ${props.what}`}
        body="Your work is safe. Try again in a moment."
        onRetry={() => props.onRetry()}
      />
    </Show>
  );
}

export const ROW =
  'flex items-center gap-orb-3 rounded-orb-md px-orb-3 py-orb-2 text-orb-base text-orb-text hover:bg-orb-bg-2';
export const LIST = 'divide-y divide-orb-line rounded-orb-md border border-orb-line bg-orb-surface';
