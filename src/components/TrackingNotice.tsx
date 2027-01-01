// The account's answer about being recorded (ADR-0044): this browser follows it,
// and a card asks once more when the server says enough time went by since a no.
// Only for people who are signed in (ADR-0064); a visitor is counted without a
// person, and can choose on the page about it. A build without analytics never asks.
// When the terms changed since they agreed, the popup about that comes instead.
import { useLocation } from '@solidjs/router';
import {
  Errored,
  Loading,
  Show,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onSettled,
} from 'solid-js';

import type { MeProfile, signOut } from '../lib/auth';
import { mustAcceptTerms, termsChanged } from '../lib/consent-rules';
import { accountPath, needsTerms, USAGE_DATA } from '../lib/nav/addresses';
import { trackingAvailable } from '../lib/telemetry';
import {
  chooseTracking,
  loadTrackingChoice,
  readTrackingChoice,
  setTrackingNoticeOpen,
} from '../lib/tracking-choice';

/** The pages that have the switch. */
const QUIET = [USAGE_DATA, accountPath('data')];

const Question = lazy(() => import('./AccountQuestion'));

export function TrackingNotice(props: { me: () => MeProfile | null; signOut: typeof signOut }) {
  const location = useLocation();
  // Whether this build records at all; undefined until the page has mounted.
  const [ready, setReady] = createSignal<boolean>();
  const [closed, setClosed] = createSignal(false);

  onSettled(() => {
    const available = trackingAvailable();
    if (available) loadTrackingChoice();
    setReady(available);
  });

  createEffect(
    () => (ready() ? props.me()?.consent?.tracking : undefined),
    (answer) => {
      if (typeof answer !== 'boolean') return;
      const choice = answer ? 'on' : 'off';
      if (readTrackingChoice() !== choice) chooseTracking(choice);
    },
  );

  const asking = createMemo(() => {
    if (!ready() || closed() || QUIET.includes(location.pathname)) return false;
    const me = props.me();
    return me !== null && !mustAcceptTerms(me) && me.consent?.askAgain === true;
  });
  const newTerms = () =>
    ready() !== undefined && needsTerms(location.pathname) && termsChanged(props.me());
  createEffect(asking, (open) => {
    setTrackingNoticeOpen(open);
    return () => setTrackingNoticeOpen(false);
  });

  return (
    <Errored fallback={null}>
      <Loading fallback={null}>
        <Show when={asking() || newTerms()}>
          <Question
            terms={newTerms()}
            me={props.me}
            signOut={props.signOut}
            onClose={() => setClosed(true)}
          />
        </Show>
      </Loading>
    </Errored>
  );
}
