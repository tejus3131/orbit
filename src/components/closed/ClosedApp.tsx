// The whole app where Orbit is not open (ADR-0046). App.tsx draws this instead
// of itself, so the address stays and no page, header, footer or background
// work of the app is there. Only unsubscribing is let through.
import { Title } from '@solidjs/meta';
import { useAction, useLocation } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import { Errored, Loading, Show, type ParentProps } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { cachePurge } from '../../lib/cache';
import { askFirst } from '../../lib/confirm';
import { closedCountry } from '../../lib/closed-country';
import { opensAnywhere } from '../../lib/nav/addresses';
import { outboxPurgeUser } from '../../lib/outbox-store';
import { signOutQuestion } from '../../lib/questions';
import { dismissToast, toast } from '../../lib/toasts';
import { DangerZone } from '../profile/DangerZone';
import { YourDataSection } from '../profile/YourDataSection';
import { StatusPage } from '../StatusPage';
import { Button } from '../ui/Button';
import { PageLoading } from '../ui/Feedback';
import { ConfirmHost } from '../ConfirmHost';
import { ToastRegion } from '../ui/Toast';
import { ClosedLanding } from './ClosedLanding';
import { ClosedScreen } from './ClosedScreen';

type SignOut = typeof import('../../lib/auth').signOut;

function Account(props: { me: MeProfile; signOut: SignOut }) {
  const endSession = useAction(props.signOut);
  const leave = async () => {
    // Nothing of the account stays on the device (ADR-0022).
    cachePurge();
    outboxPurgeUser(props.me.id);
    await endSession(new FormData());
  };
  return (
    <>
      <div class="flex flex-wrap items-center justify-between gap-orb-3 text-orb-md text-orb-text-2">
        <span class="min-w-0 flex-1">
          <span class="block truncate">Signed in as {props.me.email}</span>
          <span class="text-orb-sm text-orb-text-3">You can’t sign in again from here.</span>
        </span>
        <Button
          variant="secondary"
          onClick={() =>
            askFirst({
              ...signOutQuestion(leave),
              note: 'You can’t sign in again from here.',
            })
          }
        >
          Sign out…
        </Button>
      </div>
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
      <ConfirmHost ready />
      <ToastRegion toast={toast()} onDismiss={dismissToast} />
    </div>
  );
}
