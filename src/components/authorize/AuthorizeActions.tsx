// Extracted from the MCP authorize route (card #137): the anti-phishing
// host confirmation for non-loopback callbacks, and the Allow/Deny
// actions with their error and denied notices. Render-only: props in,
// events out; the busy/error/denied/host-confirm state lives in the route.
import { Show } from 'solid-js';

import { brand } from '../../lib/brand';
import { Button } from '../ui/Button';
import { CONTROL } from '../ui/styles';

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
        <p role="alert" class="mt-orb-3 rounded-orb-md bg-orb-danger-tint p-orb-3 text-orb-md">
          {props.error}{' '}
          <Show when={props.error?.includes('sign in')}>
            <a href={props.signInUrl} class="font-semibold underline">
              Sign in
            </a>
          </Show>
        </p>
      </Show>

      <Show when={props.denied}>
        <p role="status" class="mt-orb-3 rounded-orb-md bg-orb-bg-1 p-orb-3 text-orb-md">
          Request denied — nothing was shared. Taking you back to {brand.name}…
        </p>
      </Show>

      <Show when={!props.loopback}>
        <div class="mt-orb-3 border-t border-orb-line pt-orb-3 text-orb-md">
          <p class="mb-orb-2 font-medium">Confirm the callback host</p>
          <p class="mb-orb-2 text-orb-sm text-orb-text-2">
            This client is redirecting somewhere other than your machine. To make sure the
            authorization code isn't shipped to a lookalike, type{' '}
            <span class="font-orb-mono font-semibold">{props.callbackHost}</span> to enable Allow.
          </p>
          <input
            value={props.confirmValue}
            onInput={(event) => props.onConfirmInput(event.currentTarget.value)}
            placeholder={props.callbackHost}
            aria-label="Callback host"
            data-orb=""
            class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2 font-orb-mono']}
          />
        </div>
      </Show>

      <div class="mt-orb-4 flex flex-col gap-orb-2 sm:flex-row sm:justify-end">
        <Show when={!props.denied}>
          <Button variant="secondary" size="lg" onClick={() => props.onDeny()}>
            Deny
          </Button>
          <Button
            size="lg"
            onClick={() => props.onAllow()}
            disabled={props.busy || !props.hostConfirmed}
          >
            {props.busy ? 'Connecting…' : 'Allow access'}
          </Button>
        </Show>
      </div>
    </>
  );
}
