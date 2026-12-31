// Where the Unsubscribe link of a release email leads. A plain form: it works
// signed out, and without scripts.
import { Title } from '@solidjs/meta';
import { useLocation, type RouteProps } from '@solidjs/router';
import { Match, Show, Switch, createSignal } from 'solid-js';

import { Button } from '../../components/ui/Button';
import { PageMark } from '../../components/ui/Feedback';
import { Surface } from '../../components/ui/Surface';
import { brand } from '../../lib/brand';
import { closedCountry } from '../../lib/closed-country';

export default function Unsubscribe(props: RouteProps<'/unsubscribe/:id'>) {
  const location = useLocation();
  const closed = closedCountry();
  const [sending, setSending] = createSignal(false);
  const state = () => location.query.state;
  return (
    <main class="mx-auto max-w-md px-orb-4 py-16 text-orb-text">
      <Title>Unsubscribe - {brand.name}</Title>
      <Surface>
        <div class="space-y-orb-4 p-orb-5">
          <Switch
            fallback={
              <>
                <h1 class="text-orb-lg font-semibold">Stop emails about what is new?</h1>
                <p class="text-orb-text-2">
                  Sign-in links, invitations and changes to our terms still come.
                </p>
                <form
                  method="post"
                  action={`/api/emails/unsubscribe/${props.params.id}`}
                  onSubmit={() => setSending(true)}
                >
                  <Button type="submit" busy={sending()}>
                    Unsubscribe
                  </Button>
                </form>
              </>
            }
          >
            <Match when={state() === 'done'}>
              <PageMark state="success" size={56} />
              <h1 class="text-orb-lg font-semibold">You are unsubscribed</h1>
              <Show when={!closed}>
                <p class="text-orb-text-2">
                  You can turn it on again in {brand.name} under{' '}
                  <a class="underline" href="/home/notifications">
                    Notifications
                  </a>
                  .
                </p>
              </Show>
            </Match>
            <Match when={state() === 'unknown'}>
              <PageMark state="missing" size={56} />
              <h1 class="text-orb-lg font-semibold">This link no longer works</h1>
              <Show
                when={!closed}
                fallback={
                  <p class="text-orb-text-2">Write to {brand.contactEmail} and we stop them.</p>
                }
              >
                <p class="text-orb-text-2">
                  Sign in and turn the emails off under{' '}
                  <a class="underline" href="/home/notifications">
                    Notifications
                  </a>
                  .
                </p>
              </Show>
            </Match>
          </Switch>
        </div>
      </Surface>
    </main>
  );
}
