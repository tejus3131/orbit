// Extracted from the MCP authorize route (card #137): the anti-phishing
// host confirmation for non-loopback callbacks, and the Allow/Deny
// actions with their error and denied notices. Render-only: props in,
// events out; the busy/error/denied/host-confirm state lives in the route.
import { Show } from 'solid-js';

import { brand } from '../../lib/brand';

export function AuthorizeActions(props: {
  callbackHost: string;
  loopback: boolean;
  confirmValue: string;
  onConfirmInput: (value: string) => void;
  error: string | null;
  signInUrl: string;
  denied: boolean;
  busy: boolean;
  hostConfirmed: boolean;
  onAllow: () => void;
  onDeny: () => void;
}) {
  return (
    <>
      <Show when={props.error}>
        <p
          role="alert"
          class="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          {props.error}{' '}
          <Show when={props.error?.includes('sign in')}>
            <a href={props.signInUrl} class="font-semibold underline">
              Sign in
            </a>
          </Show>
        </p>
      </Show>

      <Show when={props.denied}>
        <p class="mt-4 rounded-xl bg-neutral-100 p-4 text-sm text-neutral-600 dark:bg-neutral-900 dark:text-neutral-300">
          Request denied — nothing was shared. Taking you back to {brand.name}…
        </p>
      </Show>

      <Show when={!props.loopback}>
        <div class="border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <p class="mb-2 text-sm font-medium">Confirm the callback host</p>
          <p class="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
            This client is redirecting somewhere other than your machine. To make sure the
            authorization code isn't shipped to a lookalike, type{' '}
            <span class="font-mono font-semibold">{props.callbackHost}</span> to enable Allow.
          </p>
          <input
            value={props.confirmValue}
            onInput={(event) => props.onConfirmInput(event.currentTarget.value)}
            placeholder={props.callbackHost}
            class="font-mono"
          />
        </div>
      </Show>

      <div class="mt-6 flex gap-3">
        <Show when={!props.denied}>
          <button
            type="button"
            class="flex-1 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            onClick={() => props.onAllow()}
            disabled={props.busy || !props.hostConfirmed}
          >
            {props.busy ? 'Connecting…' : 'Allow access'}
          </button>
          <button
            type="button"
            class="flex-1 rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
            onClick={() => props.onDeny()}
          >
            Deny
          </button>
        </Show>
      </div>
    </>
  );
}
