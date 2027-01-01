// The failures tray (#121): the badge in the app header plus the panel
// it opens. Mounted app-wide (App.tsx) so it survives navigation — a
// failed write stays listed until retried, dismissed, or landed. The
// panel's open state lives in the shared API (#146): the sync status
// chip's failed state opens this same panel.
import { For, Show } from 'solid-js';
import { useLocation } from '@solidjs/router';

import { useOpFailures } from '../lib/op-failures';
import { signInHref } from '../lib/next-path';
import { Button, IconButton } from './ui/Button';
import { Icon } from './ui/Icon';

export function OpFailuresTray() {
  const failures = useOpFailures();
  const location = useLocation();
  const list = () => failures.list();
  // #251 — the way out of a session refusal: sign in and come back to
  // this exact place. A DOCUMENT load, not a client navigation — the
  // refused session leaves the router's query cache answering getMe
  // with the signed-in user, and a client navigation to /auth would
  // bounce straight back. The document load also preserves every
  // durably queued record: the drain re-sends the kept writes once the
  // ceremony returns.
  const signInHere = () => {
    failures.close();
    window.location.assign(signInHref(location.pathname + location.search));
  };
  return (
    <>
      <Show when={list().length > 0}>
        <button
          type="button"
          title="Changes that didn’t save"
          aria-label={`Unsaved changes: ${list().length}`}
          class="relative flex size-(--orb-control-md) items-center justify-center rounded-orb-sm text-orb-danger hover:bg-orb-bg-2 focus-visible:outline-2 focus-visible:outline-orb-accent-strong pointer-coarse:size-11"
          onClick={() => (failures.panelOpen() ? failures.close() : failures.open())}
        >
          <Icon name="warning" />
          <span class="absolute top-0 right-0 rounded-orb-full bg-orb-danger-solid px-1 text-orb-xs leading-4 font-semibold text-orb-on-solid">
            {list().length}
          </span>
        </button>
      </Show>
      <Show when={failures.panelOpen() && list().length > 0}>
        <div
          data-failures-tray=""
          class="fixed top-14 right-orb-4 z-50 max-h-[70vh] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-orb-md border border-orb-line bg-orb-surface-2 px-orb-4 py-orb-3 text-orb-md text-orb-text shadow-orb-2"
        >
          <div class="flex items-center justify-between">
            <h2 class="text-orb-base font-semibold">Didn’t save</h2>
            <IconButton icon="x" label="Close" onClick={() => failures.close()} />
          </div>
          <ul class="divide-y divide-orb-line">
            <For each={list()}>
              {(failure) => (
                <li class="py-orb-3">
                  <p class="font-medium">Couldn’t {failure.summary}</p>
                  <p class="text-orb-sm text-orb-text-2">{failure.reason}</p>
                  <p class="text-orb-sm text-orb-text-3">
                    {failure.stale ? `${failure.scope} · reverted when you left` : failure.scope}
                  </p>
                  <div class="mt-orb-2 flex items-center gap-orb-2">
                    <Show when={!failure.stale && failure.retryable}>
                      <Button size="sm" onClick={() => failures.retry(failure.id)}>
                        Retry
                      </Button>
                    </Show>
                    {/* #251 — a session refusal's way out. Offered even
                        on a stale line: the durable record outlives
                        its route, and signing back in is still the
                        user's next move either way. */}
                    <Show when={failure.signIn}>
                      <Button size="sm" onClick={() => signInHere()}>
                        Sign in
                      </Button>
                    </Show>
                    <Button variant="ghost" size="sm" onClick={() => failures.dismiss(failure.id)}>
                      Dismiss
                    </Button>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </>
  );
}
