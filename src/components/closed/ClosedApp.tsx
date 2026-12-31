// The whole app where Orbit is not open (ADR-0046). App.tsx draws this instead
// of itself, so the address stays and no page, header, footer or background
// work of the app is there. Only unsubscribing is let through.
import { Title } from '@solidjs/meta';
import { useLocation } from '@solidjs/router';
import { httpStatus, type JSX } from '@solidjs/web';
import { Errored, Loading, Show, type ParentProps } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { cachePurge } from '../../lib/cache';
import { closedCountry } from '../../lib/closed-country';
import { opensAnywhere } from '../../lib/nav/addresses';
import { outboxPurgeUser } from '../../lib/outbox-store';
import { dismissToast, toast } from '../../lib/toasts';
import { DangerZone } from '../profile/DangerZone';
import { YourDataSection } from '../profile/YourDataSection';
import { StatusPage } from '../StatusPage';
import { Button } from '../ui/Button';
import { PageLoading } from '../ui/Feedback';
import { ToastRegion } from '../ui/Toast';
import { ClosedLanding } from './ClosedLanding';
import { ClosedScreen } from './ClosedScreen';

type SignOut = JSX.FormHTMLAttributes<HTMLFormElement>['action'];

function Account(props: { me: MeProfile; signOut: SignOut }) {
  return (
    <>
      <form
        action={props.signOut}
        method="post"
        class="flex flex-wrap items-center justify-between gap-orb-3 text-orb-md text-orb-text-2"
        onSubmit={() => {
          // Nothing of the account stays on the device (ADR-0022).
          cachePurge();
          outboxPurgeUser(props.me.id);
        }}
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate">Signed in as {props.me.email}</span>
          <span class="text-orb-sm text-orb-text-3">You can’t sign in again from here.</span>
        </span>
        <Button type="submit" variant="secondary">
          Sign out
        </Button>
      </form>
      <YourDataSection />
      <DangerZone />
    </>
  );
}

export default function ClosedApp(
  props: ParentProps<{ me: () => MeProfile | null; signOut: SignOut }>,
) {
  const location = useLocation();
  const letThrough = () => opensAnywhere(location.pathname);
  if (!letThrough()) httpStatus(403);
  return (
    <div class="public-page">
      <Errored
        fallback={(_, reset) => (
          <StatusPage variant="500" primary={{ label: 'Retry', onClick: () => reset() }} />
        )}
      >
        <Title>{brand.name}</Title>
        <Loading fallback={<PageLoading />}>
          <Show
            when={letThrough()}
            fallback={
              <Show
                when={props.me()}
                fallback={
                  <ClosedLanding
                    country={closedCountry()}
                    counted={location.query.wish === 'counted'}
                    deletionAsked={location.query.deletion === 'scheduled'}
                  />
                }
              >
                {(me) => (
                  <ClosedScreen country={closedCountry()}>
                    <Account me={me()} signOut={props.signOut} />
                  </ClosedScreen>
                )}
              </Show>
            }
          >
            {props.children}
          </Show>
        </Loading>
      </Errored>
      <ToastRegion toast={toast()} onDismiss={dismissToast} />
    </div>
  );
}
