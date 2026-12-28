// Tells people that Orbit records how it is used, before it links any of it to
// them (ADR-0038). Where the law wants a yes first it asks, and both answers
// weigh the same; elsewhere it says so and waits for "Got it". Unanswered,
// usage stays anonymous. A build without analytics never shows it.
import { Show, createSignal, onSettled } from 'solid-js';

import { brand } from '../lib/brand';
import { PRIVACY, TERMS } from '../lib/nav/addresses';
import { trackingAvailable } from '../lib/telemetry';
import {
  chooseTracking,
  loadTrackingChoice,
  readTrackingChoice,
  setTrackingNoticeOpen,
  trackingChoice,
  visitorMustBeAsked,
  type TrackingChoice,
} from '../lib/tracking-choice';
import { Button } from './ui/Button';
import { Switch } from './ui/Choice';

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

  const answer = (choice: TrackingChoice) => {
    chooseTracking(choice);
    setTrackingNoticeOpen(false);
  };

  return (
    <Show when={askFirst() !== null && trackingChoice() === null}>
      <section
        aria-label="How your use is recorded"
        class="fixed inset-x-orb-3 bottom-orb-3 z-[60] rounded-orb-lg border border-orb-line-2 bg-orb-surface p-orb-4 text-orb-md text-orb-text shadow-orb-3 sm:right-auto sm:w-96"
      >
        <p class="text-orb-text-2">
          {brand.name} is free, and in return we record how it is used: pages, clicks, errors and
          screen recordings with all text hidden, linked to your account. Our{' '}
          <a href={TERMS} class="underline underline-offset-2 hover:text-orb-text">
            terms
          </a>{' '}
          and{' '}
          <a href={PRIVACY} class="underline underline-offset-2 hover:text-orb-text">
            privacy policy
          </a>{' '}
          have changed to say so.
        </p>
        <div class="mt-orb-3 flex flex-wrap gap-orb-2">
          <Show
            when={askFirst()}
            fallback={
              <Button variant="primary" onClick={() => answer('on')}>
                Got it
              </Button>
            }
          >
            <Button variant="secondary" onClick={() => answer('on')}>
              Allow
            </Button>
            <Button variant="secondary" onClick={() => answer('off')}>
              Don’t allow
            </Button>
          </Show>
        </div>
      </section>
    </Show>
  );
}

/** The way to change the answer later: in "Your data" and in the policy. */
export function TrackingSwitch() {
  return (
    // The notice above reads the answer once per page load.
    <Show when={trackingChoice() !== undefined}>
      <Switch
        label="Record how I use Orbit in this browser"
        checked={trackingChoice() === 'on'}
        onChange={(next) => {
          chooseTracking(next ? 'on' : 'off');
          setTrackingNoticeOpen(false);
        }}
      />
    </Show>
  );
}
