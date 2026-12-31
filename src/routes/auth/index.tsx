import { useNavigate, useSearchParams, useSubmissions } from '@solidjs/router';
import { Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';

import { AuthTabs, OrLine, ProviderButtons } from '../../components/auth/AuthForms';
import { createDoors } from '../../components/auth/create-doors';
import { Alert, InboxPanel } from '../../components/auth/InboxPanel';
import { OfflineNote } from '../../components/OfflineNote';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Surface } from '../../components/ui/Surface';
import { CONTROL } from '../../components/ui/styles';
import { getMe, signIn, signInWithProvider } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { closedCountry, countryName } from '../../lib/closed-country';
import { OPEN, PRIVACY, TERMS } from '../../lib/nav/addresses';
import { safeNext } from '../../lib/next-path';
import { readSentTo, writeSentTo } from '../../lib/signin-sent';
import { SeoHead } from '../../lib/seo';
import { useOffline } from '../../lib/use-offline';

/**
 * The sign-in screen, and the form to create an account beside it: whatever
 * someone picks, an address without an account gets one, and the welcome page
 * asks for the terms (ADR-0044). Every visitor is offered the same doors (#223),
 * the emailed link (a form posting the server action, so it works without
 * JavaScript) and the discoverable passkey ceremony, plus Google and
 * GitHub. Nothing about the typed email changes what the screen offers,
 * says or how long it takes. A success redirects to ?sent=1 (the inbox
 * panel); a refusal shows in the form.
 */

export default function SignIn() {
  const [search] = useSearchParams<{
    sent?: string;
    error?: string;
    next?: string;
    deletion?: string;
    form?: string;
  }>();
  const navigate = useNavigate();
  const [notice, setNotice] = createSignal<string | null>(null);

  // Already signed in? The sign-in page is for the signed-out — bounce to
  // the dashboard (the query refreshes post-ceremony, so this also covers
  // a passkey login landing back here). A valid session is never asked to
  // authenticate again just to keep using Orbit.
  const me = createMemo(() => getMe());
  // The return path, validated once through the shared gate — the same
  // rule the server actions apply to their `next` form fields.
  const nextPath = createMemo(() => safeNext(search.next) ?? OPEN);
  // Two forms on one page. The address says which, so both work without
  // JavaScript and Back goes from one to the other.
  // Where Orbit is not open, people sign in only to take their data away.
  const closed = closedCountry();
  const creating = () => !closed && search.form === 'create';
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

  const { busy, going, nowBusy, cancelled, autofill, usePasskey } = createDoors({
    provider: signInWithProvider,
    next: nextPath,
    onNotice: setNotice,
  });

  onSettled(() => {
    // Only while the sign-in form is live: not on the "check your
    // inbox" panel, not for a visitor who is already signed in.
    if (search.sent || creating() || me()?.id) return;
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
            <Show
              when={!closed}
              fallback={
                <p class="mt-orb-3 text-orb-md text-orb-text-2">
                  {brand.name} isn’t open in {countryName(closed) ?? 'your country'}. Sign in to
                  export or delete your data.
                </p>
              }
            >
              <AuthTabs
                creating={creating()}
                next={nextPath()}
                onSwitch={() => {
                  autofill.stop();
                  setNotice(null);
                  clearRefusals();
                }}
              />
              <p class="mt-orb-3 text-orb-md text-orb-text-2">
                {creating()
                  ? 'Pick how you want to sign in. There is no password.'
                  : 'Welcome back. There is no password.'}
              </p>
            </Show>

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
              <input type="hidden" name="form" value={creating() ? 'create' : 'sign_in'} />
              <label class="text-orb-md font-medium" for="email">
                Email
              </label>
              <input
                // The `webauthn` hint token is what lets the browser attach
                // passkeys to this field's autofill (card #110): the
                // conditional request below runs while the person types,
                // and browsers without Conditional UI offer nothing here —
                // the passkey door stays the button below for them.
                autocomplete={creating() ? 'email' : 'username webauthn'}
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
                {creating() ? 'Create account with email' : 'Email me a sign-in link'}
              </Button>
            </form>

            <OrLine />

            <div class="flex flex-col gap-orb-2">
              {/* A passkey belongs to an account, so a new one has none yet. */}
              <Show when={!creating()}>
                <Button
                  variant="secondary"
                  size="lg"
                  busy={busy() === 'passkey' || busy() === 'signed-in'}
                  disabled={busy() !== false || offline()}
                  onClick={() => void usePasskey()}
                >
                  <Show
                    when={busy() !== 'passkey' && busy() !== 'signed-in'}
                    fallback={
                      busy() === 'passkey' ? 'Waiting for your passkey…' : `Opening ${brand.name}…`
                    }
                  >
                    <Icon name="lock" />
                    Sign in with a passkey
                  </Show>
                </Button>
              </Show>
              <Show when={cancelled()}>
                <p role="status" class="text-orb-sm text-orb-text-2">
                  Cancelled — nothing was signed in. Try again, or use the email link.
                </p>
              </Show>

              <ProviderButtons
                action={signInWithProvider}
                creating={creating()}
                next={nextPath()}
                disabled={busy() !== false || offline()}
                going={going()}
                onSubmit={(provider) => {
                  autofill.stop();
                  nowBusy(provider);
                }}
              />
            </div>
          </Show>
          <div class="mt-orb-2 empty:hidden">
            <OfflineNote label="You’re offline. Signing in needs a connection." />
          </div>
        </div>
      </Surface>
      <Show when={!closed}>
        <p class="mt-orb-4 text-center text-orb-sm text-orb-text-3">
          You stay signed in on this device. Read our{' '}
          <a href={TERMS} class="underline hover:text-orb-text">
            Terms
          </a>{' '}
          and{' '}
          <a href={PRIVACY} class="underline hover:text-orb-text">
            Privacy Policy
          </a>
          .
        </p>
      </Show>
    </main>
  );
}
