// Extracted from the MCP authorize route (card #137): the signed-out
// gate panels — the checking-session note and the sign-in prompt (which
// must come back to THIS page with the full OAuth request intact).
// Render-only: props in, events out.
import { Show } from 'solid-js';

import { buttonClass } from '../ui/Button';

export function SignInGate(props: { valid: boolean; signedIn: boolean | null; signInUrl: string }) {
  return (
    <>
      <Show when={props.valid && props.signedIn === null}>
        <div class="mt-orb-4 rounded-orb-lg border border-orb-line bg-orb-surface p-orb-5 text-center text-orb-md">
          <p class="text-orb-text-2">Checking your session…</p>
        </div>
      </Show>
      <Show when={props.valid && props.signedIn === false}>
        <div class="mt-orb-4 rounded-orb-lg border border-orb-line bg-orb-surface p-orb-5 text-center text-orb-md">
          <p class="text-orb-text-2">You need to sign in to authorize an agent.</p>
          <a href={props.signInUrl} class={[buttonClass('primary', 'lg'), 'mt-orb-3']}>
            Sign in
          </a>
        </div>
      </Show>
    </>
  );
}
