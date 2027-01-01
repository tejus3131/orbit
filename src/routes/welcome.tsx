// After the first sign-in, however it happened (ADR-0044): who you are, and two
// questions. The terms are needed; being recorded is a choice, never ticked in
// advance. Then on to where they were going, an invite included. People who were
// here before see it once too, and again when the terms change.
import { Title } from '@solidjs/meta';
import { useAction, useNavigate, useSearchParams } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import { Show, createEffect, createMemo, createSignal } from 'solid-js';

import { OfflineNote } from '../components/OfflineNote';
import { PictureField } from '../components/profile/PictureField';
import { StatusPage } from '../components/StatusPage';
import { Button } from '../components/ui/Button';
import { Checkbox } from '../components/ui/Choice';
import { Surface } from '../components/ui/Surface';
import { CONTROL } from '../components/ui/styles';
import { getMe, signOut, type MeProfile } from '../lib/auth';
import { brand } from '../lib/brand';
import { cachePurge } from '../lib/cache';
import { askFirst } from '../lib/confirm';
import { signOutQuestion } from '../lib/questions';
import { acceptWelcome } from '../lib/consent-answer';
import { mustAcceptTerms } from '../lib/consent-rules';
import { errorMessage } from '../lib/error-message';
import { accountPath, OPEN, PRIVACY, TERMS, USAGE_DATA, welcomeHref } from '../lib/nav/addresses';
import { safeNext, signInHref } from '../lib/next-path';
import { updateProfile } from '../lib/profile';
import { track } from '../lib/telemetry';
import { useOffline } from '../lib/use-offline';

const LINK = 'underline underline-offset-2 hover:text-orb-text';
const NEW_ACCOUNT_MS = 24 * 60 * 60_000;

export const route = {
  preload: async () => {
    if (!(await getMe())) httpStatus(401);
  },
};

export default function Welcome() {
  const [search] = useSearchParams<{ next?: string }>();
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  const next = () => safeNext(search.next) ?? OPEN;
  // Also how Continue leaves: once the account says yes, there is nothing to ask.
  // Nothing to ask from the start: this page is still hydrating, and only a page
  // load clears it away (see App.tsx).
  let asked = false;
  createEffect(
    () => {
      const profile = me();
      return profile !== null && !mustAcceptTerms(profile);
    },
    (done) => {
      if (!done) asked = true;
      else if (asked) navigate(next(), { replace: true });
      else window.location.replace(next());
    },
  );
  return (
    <Show
      when={me()}
      fallback={
        <StatusPage
          variant="401"
          primary={{ label: 'Sign in', href: signInHref(welcomeHref(next())) }}
        />
      }
    >
      {(profile) => <WelcomeForm profile={profile} next={next()} />}
    </Show>
  );
}

function WelcomeForm(props: { profile: () => MeProfile; next: string }) {
  const offline = useOffline();
  const endSession = useAction(signOut);
  const openedAt = Date.now();
  const [terms, setTerms] = createSignal(false);
  const [tracking, setTracking] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const first = () => Date.now() - Date.parse(props.profile().created_at) < NEW_ACCOUNT_MS;
  const invited = () => props.next.startsWith('/invite/');

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement) || saving()) return;
    if (!terms()) {
      setError('Tick the first box to go on.');
      return;
    }
    setSaving(true);
    setError(null);
    const displayName = String(new FormData(form).get('display_name') ?? '').trim();
    try {
      if (displayName !== (props.profile().display_name ?? '')) {
        await updateProfile({ displayName });
      }
      const wasFirst = first();
      await acceptWelcome(tracking());
      track('welcome_done', {
        first: wasFirst,
        seconds: Math.round((Date.now() - openedAt) / 1000),
        invited: invited(),
      });
    } catch (reason) {
      setError(errorMessage(reason, 'That did not save. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main class="mx-auto flex min-h-[80vh] w-full max-w-md flex-col justify-center px-4 py-orb-6 text-orb-text">
      <Title>Welcome - {brand.name}</Title>
      <Surface radius="lg">
        <form class="flex flex-col gap-orb-5 p-orb-5" onSubmit={save} novalidate>
          <div>
            <h1 class="text-orb-xl font-semibold">
              {first() ? 'Set up your profile' : 'Before you go on'}
            </h1>
            <p class="mt-orb-1 text-orb-md text-orb-text-2">
              {first()
                ? invited()
                  ? 'This is how your team will see you. Your invitation comes next.'
                  : 'This is how others will see you.'
                : 'Our terms and privacy policy have changed. Check your profile and agree to them once.'}
            </p>
          </div>

          <PictureField profile={props.profile} />

          <label class="flex flex-col gap-orb-1 text-orb-md font-medium">
            Your name
            <input
              data-orb=""
              class={[CONTROL, 'h-(--orb-control-lg) border-orb-line-2 font-normal']}
              name="display_name"
              autocomplete="name"
              defaultValue={props.profile().display_name ?? ''}
              placeholder="Ada Lovelace"
              maxlength="80"
            />
          </label>

          <div class="flex flex-col gap-orb-3 border-t border-orb-line pt-orb-4">
            <Checkbox
              long
              label={
                <span>
                  I am 18 or older and I agree to the{' '}
                  <a href={TERMS} target="_blank" class={LINK}>
                    Terms
                  </a>{' '}
                  and the{' '}
                  <a href={PRIVACY} target="_blank" class={LINK}>
                    Privacy Policy
                  </a>
                </span>
              }
              checked={terms()}
              onChange={(on) => {
                setTerms(on);
                if (on) setError(null);
              }}
            />
            <div>
              <Checkbox
                long
                label={
                  <span>
                    Help make {brand.name} better <span class="text-orb-text-3">(optional)</span>
                  </span>
                }
                checked={tracking()}
                onChange={setTracking}
              />
              <p class="pl-6 text-orb-sm text-orb-text-2">
                Let us record how you use it, with your name: pages, clicks, errors, and the screen
                with all text hidden. Never what you write, and we never sell it.{' '}
                <a href={USAGE_DATA} target="_blank" class={LINK}>
                  How it works
                </a>
              </p>
            </div>
          </div>

          <div class="flex flex-col gap-orb-2">
            <Show when={error()}>
              <p role="alert" class="text-orb-md text-orb-danger">
                {error()}
              </p>
            </Show>
            <Button type="submit" size="lg" busy={saving()} disabled={offline()}>
              {saving() ? 'Saving…' : 'Continue'}
            </Button>
            <OfflineNote label="You’re offline. This needs a connection." />
          </div>
        </form>
      </Surface>
      <p class="mt-orb-4 text-center text-orb-sm text-orb-text-3">
        Signed in as {props.profile().email}.{' '}
        <button
          type="button"
          class={LINK}
          onClick={() =>
            askFirst(
              signOutQuestion(async () => {
                cachePurge();
                await endSession(new FormData());
              }),
            )
          }
        >
          Sign out
        </button>
        <span aria-hidden="true"> · </span>
        <a href={accountPath('data')} class={LINK}>
          Export or delete your data
        </a>
      </p>
    </main>
  );
}
