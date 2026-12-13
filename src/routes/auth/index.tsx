import { useNavigate, useSearchParams, useSubmissions } from '@solidjs/router';
import { revalidate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';

import { Alert, InboxPanel } from '../../components/auth/InboxPanel';
import { OfflineNote } from '../../components/OfflineNote';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Surface } from '../../components/ui/Surface';
import { CONTROL } from '../../components/ui/styles';
import { getMe, signIn, signInWithProvider } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { OPEN } from '../../lib/nav/addresses';
import { safeNext } from '../../lib/next-path';
import { readSentTo, writeSentTo } from '../../lib/signin-sent';
import { SeoHead } from '../../lib/seo';
import { createPasskeyAutofillGate } from '../../lib/passkey-autofill';
import { passkeysSupported, signInWithPasskey } from '../../lib/passkey';
import { browserClient } from '../../lib/supabase-client';
import { useOffline } from '../../lib/use-offline';

/**
 * The sign-in screen: every visitor is offered the same two doors (#223).
 *   - "Email me a sign-in link" submits the form. The account is created
 *     on first sign-in, and the app then prompts to add a passkey.
 *   - "Sign in with a passkey" runs the DISCOVERABLE ceremony: the
 *     browser offers only passkeys enrolled for THIS site and the
 *     account resolves from the credential — no email is involved.
 * Both paths run the same way for every address; nothing about the
 * typed email changes what the screen offers, says, or how long it
 * takes. Google / GitHub continue through Supabase OAuth and land on
 * /auth/confirm, the same session-establishing hop the email link uses.
 *
 * The form carries the magic-link server action — that is the no-JS
 * path, and with JavaScript the router runs the same request itself.
 * While it is in flight the router marks the form `aria-busy` (its own
 * indicator, set synchronously) and the form dims and stops taking
 * clicks; a success redirects to ?sent=1, which swaps the form for the
 * "check your inbox" panel. A refused request is recorded as a
 * submission for the action and surfaces in the error area below.
 */

const PROVIDERS = [
  { id: 'google', label: 'Continue with Google' },
  { id: 'github', label: 'Continue with GitHub' },
] as const;

export default function SignIn() {
  const [search] = useSearchParams<{
    sent?: string;
    error?: string;
    next?: string;
    deletion?: string;
  }>();
  const navigate = useNavigate();
  // Busy tracks only the passkey ceremony — the link request's in-flight
  // state is the router's own `aria-busy` on the form (a signal written
  // while the router runs an action settles with it, so it could never
  // paint in flight).
  const [busy, setBusy] = createSignal<false | 'passkey'>(false);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [cancelled, setCancelled] = createSignal(false);

  // Already signed in? The sign-in page is for the signed-out — bounce to
  // the dashboard (the query refreshes post-ceremony, so this also covers
  // a passkey login landing back here). A valid session is never asked to
  // authenticate again just to keep using Orbit.
  const me = createMemo(() => getMe());
  // The return path, validated once through the shared gate — the same
  // rule the server actions apply to their `next` form fields.
  const nextPath = createMemo(() => safeNext(search.next) ?? OPEN);
  createEffect(
    () => me()?.id,
    (id) => {
      if (id) {
        navigate(nextPath());
      }
    },
  );

  // The link form's own submissions. The router records a REFUSED request
  // here when it settles; a success never lands — the action's redirect
  // swaps the form for the inbox panel — so the latest submission, when
  // there is one, is always a refusal to show.
  const offline = useOffline();
  const linkSubmissions = useSubmissions(signIn);
  const linkError = createMemo(() => {
    const last = linkSubmissions[linkSubmissions.length - 1];
    const error = last?.error;
    if (!error) return null;
    return error instanceof Error ? error.message : String(error);
  });

  // The router keeps a refused submission until cleared; without this an old
  // refusal would sit on the inbox panel after the next request succeeded.
  const clearRefusals = () => [...linkSubmissions].forEach((entry) => entry.clear());

  // A return visit in the same tab (an expired link, "Change address")
  // starts with the address already typed.
  const prefill = (input: HTMLInputElement) => {
    const stored = readSentTo();
    if (stored && !input.value) input.value = stored.email;
  };

  const usePasskey = async () => {
    autofill.stop();
    setCancelled(false);
    setNotice(null);
    if (!passkeysSupported() || !browserClient()) {
      setNotice('Passkeys are unavailable in this browser — email a link instead.');
      return;
    }
    setBusy('passkey');
    const result = await signInWithPasskey();
    setBusy(false);
    if (!result.ok) {
      // A dismissal is not an error: say so quietly and leave the form
      // ready for another try (or the email fallback).
      setCancelled(result.cancelled === true);
      setNotice(result.cancelled ? null : (result.error ?? 'Passkey sign-in failed.'));
      return;
    }
    // The ceremony wrote the session cookies; the page's cached queries
    // still think this visitor is signed out (me/workspaces were read
    // before the session existed) — refresh them BEFORE navigating, or
    // the landing renders one more time and the dashboard needs a manual
    // reload.
    revalidate('me');
    revalidate('workspaces');
    // Land where the flow asked (invite acceptance) or home.
    navigate(nextPath());
  };

  // Passkey autofill (#110): the gate owns the conditional request —
  // start once the screen is up, abort on any explicit take-over, and
  // only act on a resolution the person actually caused. The rules and
  // their reasons live with the gate (src/lib/passkey-autofill.ts).
  const autofill = createPasskeyAutofillGate({
    onSignedIn: () => {
      // Same landing as the button: refresh the cached signed-out
      // queries before navigating, or the dashboard needs a reload.
      revalidate('me');
      revalidate('workspaces');
      navigate(nextPath());
    },
    onFailed: (message) => setNotice(message),
  });

  onSettled(() => {
    // Only while the sign-in form is live: not on the "check your
    // inbox" panel, not for a visitor who is already signed in.
    if (search.sent || me()?.id) return;
    void autofill.start();
    return autofill.stop;
  });

  return (
    <main class="mx-auto flex min-h-[80vh] w-full max-w-sm flex-col justify-center px-4 py-orb-6 text-orb-text">
      <SeoHead
        title={`Sign in - ${brand.name}`}
        description={`Sign in to ${brand.name} — ${brand.description}`}
        path="/auth"
      />
      <Surface radius="lg">
        <div class="p-orb-5">
          <h1 class="text-orb-xl font-semibold">Welcome to {brand.name}</h1>

          <Show when={search.deletion}>
            <p role="status" class="mt-orb-3 rounded-orb-sm bg-orb-bg-1 p-orb-3 text-orb-md">
              Your account will be deleted in 30 days. Sign in before then to keep it.
            </p>
          </Show>

          <Show
            when={!search.sent}
            fallback={
              <InboxPanel
                action={signIn}
                error={linkError()}
                offline={offline()}
                onSend={clearRefusals}
              />
            }
          >
            <p class="mt-orb-1 text-orb-md text-orb-text-2">
              Sign in or create an account. There is no password.
            </p>

            <form
              action={signIn}
              method="post"
              class="mt-orb-4 flex flex-col gap-orb-2 aria-busy:pointer-events-none aria-busy:opacity-70"
              onSubmit={(event) => {
                autofill.stop();
                clearRefusals();
                const data = new FormData(event.currentTarget);
                writeSentTo({
                  email: String(data.get('email') ?? '').trim(),
                  next: nextPath() === OPEN ? null : nextPath(),
                });
              }}
            >
              <label class="text-orb-md font-medium" for="email">
                Email
              </label>
              <input
                // The `webauthn` hint token is what lets the browser attach
                // passkeys to this field's autofill (card #110): the
                // conditional request below runs while the person types,
                // and browsers without Conditional UI offer nothing here —
                // the passkey door stays the button below for them.
                autocomplete="username webauthn"
                data-orb=""
                ref={prefill}
                id="email"
                name="email"
                type="email"
                required
                placeholder="you@example.com"
                class={[CONTROL, 'h-(--orb-control-lg) border-orb-line-2']}
                onFocus={autofill.markFieldEngaged}
                onInput={autofill.markFieldEngaged}
              />
              <Show when={search.error || notice() || linkError()}>
                <Alert text={search.error || notice() || linkError()!} />
              </Show>
              <Show when={nextPath() !== OPEN}>
                <input type="hidden" name="next" value={nextPath()} />
              </Show>
              {/* The form's own submit is the whole email-link flow — the
                  same request with or without JavaScript. While it is in
                  flight the router's `aria-busy` dims the form and stops
                  further clicks. */}
              <Button type="submit" size="lg" disabled={busy() !== false || offline()}>
                Email me a sign-in link
              </Button>
            </form>

            <div class="my-orb-3 flex items-center gap-orb-3">
              <span class="h-px flex-1 bg-orb-line" />
              <span class="text-orb-sm text-orb-text-3">or</span>
              <span class="h-px flex-1 bg-orb-line" />
            </div>

            <div class="flex flex-col gap-orb-2">
              <Button
                variant="secondary"
                size="lg"
                disabled={busy() !== false || offline()}
                onClick={() => void usePasskey()}
              >
                <Show when={busy() !== 'passkey'} fallback="Waiting for your passkey…">
                  <Icon name="lock" />
                  Sign in with a passkey
                </Show>
              </Button>
              <Show when={cancelled()}>
                <p role="status" class="text-orb-sm text-orb-text-2">
                  Cancelled — nothing was signed in. Try again, or use the email link.
                </p>
              </Show>

              <For each={[...PROVIDERS]}>
                {(provider) => (
                  <form
                    action={signInWithProvider}
                    method="post"
                    class="flex flex-col"
                    onSubmit={() => autofill.stop()}
                  >
                    <input type="hidden" name="provider" value={provider.id} />
                    <Show when={nextPath() !== OPEN}>
                      <input type="hidden" name="next" value={nextPath()} />
                    </Show>
                    <Button
                      type="submit"
                      variant="secondary"
                      size="lg"
                      disabled={busy() !== false || offline()}
                    >
                      {provider.label}
                    </Button>
                  </form>
                )}
              </For>
            </div>
          </Show>
          <div class="mt-orb-2 empty:hidden">
            <OfflineNote label="You’re offline. Signing in needs a connection." />
          </div>
        </div>
      </Surface>
      <p class="mt-orb-4 text-center text-orb-sm text-orb-text-3">
        You stay signed in on this device. By continuing you accept the{' '}
        <a href="/terms" class="underline hover:text-orb-text">
          Terms
        </a>{' '}
        and{' '}
        <a href="/privacy" class="underline hover:text-orb-text">
          Privacy Policy
        </a>
        .
      </p>
    </main>
  );
}
