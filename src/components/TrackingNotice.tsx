// Asks whether Orbit may record how it is used (ADR-0044). Signed in, the account
// has the answer and this browser follows it; the card comes back only when the
// server says enough time went by since a no. Signed out, this browser has it.
// Unanswered, use is counted without a person. A build without analytics never
// asks.
import { useLocation } from '@solidjs/router';
import { Loading, Show, createEffect, createMemo, createSignal, lazy, onSettled } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { mustAcceptTerms } from '../lib/consent-rules';
import { accountPath, AUTH, UNAVAILABLE, USAGE_DATA, WELCOME } from '../lib/nav/addresses';
import { trackingAvailable } from '../lib/telemetry';
import {
  chooseTracking,
  loadTrackingChoice,
  readTrackingChoice,
  setTrackingNoticeOpen,
  trackingChoice,
} from '../lib/tracking-choice';

/** Signing up, where the welcome page asks; the pages that have the
 *  switch; and the page for people who cannot come in. */
const QUIET = [AUTH, WELCOME, USAGE_DATA, UNAVAILABLE, accountPath('data')];

const View = lazy(() =>
  import('./TrackingNoticeView').then((m) => ({ default: m.TrackingNoticeView })),
);

export function TrackingNotice(props: { me: () => MeProfile | null }) {
  const location = useLocation();
  const [ready, setReady] = createSignal(false);
  const [closed, setClosed] = createSignal(false);

  onSettled(() => {
    if (!trackingAvailable()) return;
    loadTrackingChoice();
    setReady(true);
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
    if (!me) return trackingChoice() === null;
    return !mustAcceptTerms(me) && me.consent?.askAgain === true;
  });
  createEffect(asking, (open) => {
    setTrackingNoticeOpen(open);
    return () => setTrackingNoticeOpen(false);
  });

  return (
    <Show when={asking()}>
      <Loading fallback={null}>
        <View again={props.me() !== null} onClose={() => setClosed(true)} />
      </Loading>
    </Show>
  );
}
