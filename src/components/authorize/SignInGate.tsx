// Extracted from the MCP authorize route (card #137): the signed-out
// gate panels — the checking-session note and the sign-in prompt (which
// must come back to THIS page with the full OAuth request intact).
// Render-only: props in, events out.
import { Show } from 'solid-js';

export function SignInGate(props: { valid: boolean; signedIn: boolean | null; signInUrl: string }) {
  return (
    <>
      <Show when={props.valid && props.signedIn === null}>
        <div class="mt-6 rounded-2xl border border-neutral-200 p-6 text-center dark:border-neutral-800">
          <p class="text-sm text-neutral-600 dark:text-neutral-300">Checking your session…</p>
        </div>
      </Show>
      <Show when={props.valid && props.signedIn === false}>
        <div class="mt-6 rounded-2xl border border-neutral-200 p-6 text-center dark:border-neutral-800">
          <p class="text-sm text-neutral-600 dark:text-neutral-300">
            You need to sign in to authorize an agent.
          </p>
          <a
            href={props.signInUrl}
            class="mt-3 inline-block rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            Sign in
          </a>
        </div>
      </Show>
    </>
  );
}
