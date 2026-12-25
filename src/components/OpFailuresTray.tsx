// The failures tray (#121): the badge in the app header plus the panel
// it opens. Mounted app-wide (App.tsx) so it survives navigation — a
// failed write stays listed until retried, dismissed, or landed. The
// panel's open state lives in the shared API (#146): the sync status
// chip's failed state opens this same panel.
import { For, Show } from 'solid-js';
import { useLocation } from '@solidjs/router';

import { useOpFailures } from '../lib/op-failures';
import { signInHref } from '../lib/next-path';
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
          class="relative flex h-7 w-7 items-center justify-center rounded-lg text-sm text-red-600 hover:bg-neutral-100 dark:text-red-400 dark:hover:bg-neutral-800"
          onClick={() => (failures.panelOpen() ? failures.close() : failures.open())}
        >
          <Icon name="warning" />
          <span class="absolute -right-1 -top-1 rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
            {list().length}
          </span>
        </button>
      </Show>
      <Show when={failures.panelOpen() && list().length > 0}>
        <div class="fixed right-4 top-14 z-50 max-h-[70vh] w-96 overflow-y-auto rounded-2xl border border-red-200 bg-white p-3 shadow-xl dark:border-red-900 dark:bg-neutral-900">
          <div class="mb-2 flex items-center justify-between px-1">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Didn’t save
            </h2>
            <button
              type="button"
              class="rounded-md px-1.5 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              aria-label="Close"
              onClick={() => failures.close()}
            >
              ×
            </button>
          </div>
          <ul class="flex flex-col gap-2">
            <For each={list()}>
              {(failure) => (
                <li class="rounded-xl border border-red-100 bg-red-50/60 p-3 dark:border-red-900/60 dark:bg-red-950/30">
                  <p class="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    Couldn’t {failure.summary}
                  </p>
                  <p class="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                    {failure.reason}
                  </p>
                  <p class="mt-1 text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                    {failure.stale ? `${failure.scope} · reverted when you left` : failure.scope}
                  </p>
                  <div class="mt-2 flex items-center gap-2">
                    <Show when={!failure.stale && failure.retryable}>
                      <button
                        type="button"
                        class="rounded-md bg-orb-accent px-2 py-1 text-xs font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
                        onClick={() => failures.retry(failure.id)}
                      >
                        Retry
                      </button>
                    </Show>
                    {/* #251 — a session refusal's way out. Offered even
                        on a stale line: the durable record outlives
                        its route, and signing back in is still the
                        user's next move either way. */}
                    <Show when={failure.signIn}>
                      <button
                        type="button"
                        class="rounded-md bg-orb-accent px-2 py-1 text-xs font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
                        onClick={() => signInHere()}
                      >
                        Sign in
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="rounded-md px-2 py-1 text-xs font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                      onClick={() => failures.dismiss(failure.id)}
                    >
                      Dismiss
                    </button>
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
