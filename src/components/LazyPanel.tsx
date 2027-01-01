// The net under a part of the page that ships as its own file. Without one, a
// file that does not download takes the nearest boundary with it: the whole
// board, or the whole app. Here the part stays closed, a toast says so, and
// opening it again asks for the file again.
import { Errored, Loading, onSettled } from 'solid-js';
import type { ParentProps } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { isAuthRequired } from '../lib/auth-required';
import { reportClientError } from '../lib/errors/report';
import { afterSessionEnd } from '../lib/next-path';
import { showToast } from '../lib/toasts';
import { Skeleton } from './ui/Feedback';

function Failed(props: {
  name: string;
  route: string;
  error: () => unknown;
  what?: string;
  onFail?: () => void;
}) {
  onSettled(() => {
    reportClientError({
      source: 'panel',
      panel: props.name,
      error: props.error(),
      route: props.route,
    });
    if (isAuthRequired(props.error())) {
      window.location.assign(afterSessionEnd(window.location.pathname + window.location.search));
      return;
    }
    if (props.what) {
      showToast({
        message: `Couldn’t open ${props.what}. Check your connection and try again.`,
        tone: 'danger',
      });
    }
    props.onFail?.();
  });
  return null;
}

export function LazyPanel(
  props: ParentProps<{
    /** The `panel` property of the error event. */
    name: string;
    route: string;
    /** What the person opened, as the toast says it. Leave it out for a part
     *  nobody asked for: its failure is reported, not shown. */
    what?: string;
    /** Close what was opened, so the same button works again. */
    onFail?: () => void;
    /** Stands in while the file downloads. */
    waiting?: JSX.Element;
  }>,
) {
  return (
    <Errored
      fallback={(error) => (
        <Failed
          name={props.name}
          route={props.route}
          error={error}
          what={props.what}
          onFail={props.onFail}
        />
      )}
    >
      <Loading fallback={props.waiting ?? null}>{props.children}</Loading>
    </Errored>
  );
}

/** A panel's rows while its file or its content is on the way. */
export function PanelWaiting() {
  return (
    <div class="flex flex-col gap-orb-3 p-orb-3" aria-busy="true">
      <Skeleton class="h-10 w-full" />
      <Skeleton class="h-10 w-full" />
      <Skeleton class="h-10 w-2/3" />
    </div>
  );
}
