// Draws whatever `askFirst` was called with. Once per page.
import { Show, createEffect, lazy } from 'solid-js';

import { closeQuestion, question } from '../lib/confirm';
import { LazyPanel } from './LazyPanel';

const ConfirmDialog = lazy(() =>
  import('./ui/ConfirmDialog').then((m) => ({ default: m.ConfirmDialog })),
);

/** `ready` fetches the dialog's file before it is needed, so that it opens at
 *  once, and also after the connection went. Public pages rarely ask. */
export function ConfirmHost(props: { ready?: boolean }) {
  createEffect(
    () => props.ready,
    (ready) => {
      if (ready) void import('./ui/ConfirmDialog').catch(() => {});
    },
  );
  return (
    <Show when={question()}>
      {(asked) => (
        <LazyPanel name="confirm" route="app" what="the question" onFail={closeQuestion}>
          <ConfirmDialog {...asked()} onClose={closeQuestion} />
        </LazyPanel>
      )}
    </Show>
  );
}
