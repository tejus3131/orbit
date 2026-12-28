// Tells people that Orbit records how it is used, before it links any of it to
// them (ADR-0038). Where the law wants a yes first it asks, and both answers
// weigh the same; elsewhere it says so and waits for "Got it". Unanswered,
// usage stays anonymous. A build without analytics never shows it.
import { Loading, Show, createSignal, lazy, onSettled } from 'solid-js';

import { trackingAvailable } from '../lib/telemetry';
import {
  loadTrackingChoice,
  readTrackingChoice,
  setTrackingNoticeOpen,
  trackingChoice,
  visitorMustBeAsked,
} from '../lib/tracking-choice';

const View = lazy(() =>
  import('./TrackingNoticeView').then((m) => ({ default: m.TrackingNoticeView })),
);

export function TrackingNotice() {
  const [askFirst, setAskFirst] = createSignal<boolean | null>(null);

  onSettled(() => {
    if (!trackingAvailable()) return;
    loadTrackingChoice();
    if (readTrackingChoice()) return;
    void visitorMustBeAsked().then((first) => {
      setAskFirst(first);
      setTrackingNoticeOpen(true);
    });
    return () => setTrackingNoticeOpen(false);
  });

  return (
    <Show when={askFirst() !== null && trackingChoice() === null}>
      <Loading fallback={null}>
        <View askFirst={askFirst() === true} />
      </Loading>
    </Show>
  );
}
