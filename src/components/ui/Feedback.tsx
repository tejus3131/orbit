// Waiting. A skeleton shows on a cold load that takes over 200ms; a spinner
// at once, because someone asked for it; the page's loader after a second. The delays are in motion.css.
import { Errored, Loading, Show, createSignal, lazy, onSettled } from 'solid-js';

import type { OrbitMarkState } from './OrbitMark';

const OrbitMark = lazy(() => import('./OrbitMark').then((m) => ({ default: m.OrbitMark })));

/** The mark on a page that rarely shows. Every page can become one, so the
 *  drawing is fetched when it does; its place is kept, and the words beside it
 *  never wait for it. */
export function PageMark(props: { state: OrbitMarkState; size: number }) {
  const [running, setRunning] = createSignal(false);
  onSettled(() => {
    setRunning(true);
  });
  return (
    <div style={{ width: `${props.size}px`, height: `${props.size}px` }}>
      <Show when={running()}>
        <Errored fallback={null}>
          <Loading fallback={null}>
            <OrbitMark state={props.state} size={props.size} />
          </Loading>
        </Errored>
      </Show>
    </div>
  );
}

export function Spinner(props: { label?: string }) {
  return (
    <span
      role="status"
      aria-label={props.label ?? 'Working'}
      class="orb-wait inline-flex text-orb-base"
    />
  );
}

/** A whole page that is on its way. Never a <main>: it stands in for one. */
export function PageLoading(props: { label?: string }) {
  return (
    <div
      role="status"
      class="orb-late flex min-h-[60dvh] flex-col items-center justify-center gap-orb-3 p-orb-5 text-orb-md text-orb-text-2"
    >
      <PageMark state="loading" size={72} />
      {props.label ?? 'Loading…'}
    </div>
  );
}

export function Skeleton(props: { class?: string }) {
  return (
    <div
      aria-hidden="true"
      class={['orb-pulse rounded-orb-sm bg-orb-bg-2', props.class ?? 'h-4 w-full']}
    />
  );
}
