import { useNavigate, useSearchParams, useSubmissions } from '@solidjs/router';
import { revalidate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';

import { getMe, signIn, signInWithProvider } from '../lib/auth';
import { brand } from '../lib/brand';
import { safeNext } from '../lib/next-path';
import { SeoHead } from '../lib/seo';
import {
  passkeyAutofillAvailable,
  passkeyAutofillSupported,
  passkeysSupported,
  signInWithPasskey,
  signInWithPasskeyAutofill,
} from '../lib/passkey';
import { browserClient } from '../lib/supabase-client';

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
  const [search] = useSearchParams<{ sent?: string; error?: string; next?: string }>();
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
  const nextPath = createMemo(() => safeNext(search.next) ?? '/');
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
  const linkSubmissions = useSubmissions(signIn);
  const linkError = createMemo(() => {
    const last = linkSubmissions[linkSubmissions.length - 1];
    const error = last?.error;
    if (!error) return null;
    return error instanceof Error ? error.message : String(error);
  });

  const usePasskey = async () => {
    stopAutofill();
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

  // Passkey autofill (#110): a CONDITIONAL WebAuthn request rides the
  // email field's autofill — the browser offers passkeys while the
  // person types, no modal, no visible UI of ours. It starts once the
  // screen is up (feature-detected; unsupported browsers never see it)
  // and is aborted the moment an explicit flow takes over — a link-form
  // submit, a provider submit, the passkey button — per WebAuthn's rule
  // that a conditional request must never collide with an explicit
  // ceremony. A successful pick signs in through the same path as the
  // button; everything else stays quiet (a dismissal is a non-event,
  // and only a failure the user actually caused surfaces inline).
  // `autofillStopped` latches every stop: a stop landing mid-probe (or
  // mid-challenge-fetch) must hold, or a late start begins a fresh
  // ceremony no one can abort — against an e2e virtual authenticator
  // that ever-pending request tears the browser context down at close.
  let autofillAbort: AbortController | undefined;
  let autofillStopped = false;

  function stopAutofill(): void {
    autofillStopped = true;
    autofillAbort?.abort();
    autofillAbort = undefined;
  }

  const startAutofill = async () => {
    if (autofillStopped || autofillAbort || !passkeyAutofillSupported() || !browserClient()) return;
    if (!(await passkeyAutofillAvailable())) return;
    // The probe yielded: an explicit flow may have taken over (or the
    // screen unmounted) meanwhile — never start a ceremony then.
    if (autofillStopped || autofillAbort) return;
    const controller = new AbortController();
    autofillAbort = controller;
    const result = await signInWithPasskeyAutofill(controller.signal);
    if (autofillAbort !== controller) return; // aborted or restarted meanwhile
    autofillAbort = undefined;
    if (result.ok) {
      // Same landing as the button: refresh the cached signed-out
      // queries before navigating, or the dashboard needs a reload.
      revalidate('me');
      revalidate('workspaces');
      navigate(nextPath());
      return;
    }
    if (!result.cancelled) {
      // The user picked a passkey and sign-in still failed (an expired
      // challenge after a long-idle prompt, a server refusal) — that
      // deserves the inline explanation. Everything else (the abort,
      // the browser's own dismissals) stays silent.
      setNotice(result.error ?? 'Passkey sign-in failed.');
    }
  };

  onSettled(() => {
    // Only while the sign-in form is live: not on the "check your
    // inbox" panel, not for a visitor who is already signed in.
    if (search.sent || me()?.id) return;
    void startAutofill();
    return stopAutofill;
  });

  return (
    <main class="mx-auto flex min-h-[80vh] max-w-sm flex-col justify-center px-4">
      <SeoHead
        title={`Sign in - ${brand.name}`}
        description={`Sign in to ${brand.name} — ${brand.description}`}
        path="/sign-in"
      />
      <div class="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        <h1 class="text-xl font-semibold tracking-tight">Welcome to {brand.name}</h1>

        <Show
          when={!search.sent}
          fallback={
            <div class="mt-6 rounded-lg bg-indigo-50 px-3 py-3 text-sm text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              <p class="font-medium">Check your inbox</p>
              <p class="mt-1">We sent a sign-in link. It's valid for one hour.</p>
              <p class="mt-2 text-xs text-indigo-500 dark:text-indigo-400">
                Opened it on another device? The link signs in wherever it's opened.
              </p>
            </div>
          }
        >
          <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Passwordless: a one-time email link, or a passkey your device remembers.
          </p>

          <form
            action={signIn}
            method="post"
            class="group mt-6 flex flex-col gap-3 aria-busy:opacity-70"
            onSubmit={stopAutofill}
          >
            <label class="text-sm font-medium" for="email">
              Email
            </label>
            <input
              // The `webauthn` hint token is what lets the browser attach
              // passkeys to this field's autofill (card #110): the
              // conditional request below runs while the person types,
              // and browsers without Conditional UI offer nothing here —
              // the passkey door stays the button below for them.
              autocomplete="username webauthn"
              id="email"
              name="email"
              type="email"
              required
              placeholder="you@example.com"
            />
            <Show when={search.error || notice() || linkError()}>
              <p
                class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950 dark:text-red-400"
                role="alert"
              >
                {search.error || notice() || linkError()}
              </p>
            </Show>
            <Show when={cancelled()}>
              <p class="text-xs text-neutral-400">
                Cancelled — nothing was signed in. Try again, or use the email link.
              </p>
            </Show>
            <Show when={nextPath() !== '/'}>
              <input type="hidden" name="next" value={nextPath()} />
            </Show>
            {/* The form's own submit is the whole email-link flow — the
                same request with or without JavaScript. While it is in
                flight the router's `aria-busy` dims the form and this
                stops further clicks. */}
            <button
              type="submit"
              disabled={busy() !== false}
              class="mt-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60 group-aria-busy:pointer-events-none"
            >
              Email me a sign-in link
            </button>
          </form>

          <div class="mt-4 flex items-center gap-3">
            <span class="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
            <span class="text-xs text-neutral-400">or</span>
            <span class="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
          </div>

          <button
            type="button"
            disabled={busy() !== false}
            class="mt-4 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
            onClick={() => void usePasskey()}
          >
            {busy() === 'passkey' ? 'Waiting for your passkey…' : '🔑 Sign in with a passkey'}
          </button>

          <For each={[...PROVIDERS]}>
            {(provider) => (
              <form action={signInWithProvider} method="post" class="mt-2" onSubmit={stopAutofill}>
                <input type="hidden" name="provider" value={provider.id} />
                <Show when={nextPath() !== '/'}>
                  <input type="hidden" name="next" value={nextPath()} />
                </Show>
                <button
                  type="submit"
                  disabled={busy() !== false}
                  class="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  {provider.label}
                </button>
              </form>
            )}
          </For>
        </Show>
      </div>
      <p class="mt-4 text-center text-xs text-neutral-400">
        Sessions persist — you won't need a new link every visit. By continuing you accept the{' '}
        <a href="/legal/terms" class="underline hover:text-neutral-600 dark:hover:text-neutral-300">
          Terms
        </a>{' '}
        and{' '}
        <a
          href="/legal/privacy"
          class="underline hover:text-neutral-600 dark:hover:text-neutral-300"
        >
          Privacy Policy
        </a>
        .
      </p>
    </main>
  );
}
