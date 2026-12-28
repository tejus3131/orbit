// What the tracking notice says. Its own chunk: most visits never show it.
import { Show } from 'solid-js';

import { brand } from '../lib/brand';
import { PRIVACY, TERMS } from '../lib/nav/addresses';
import { chooseTracking, setTrackingNoticeOpen, type TrackingChoice } from '../lib/tracking-choice';
import { Button } from './ui/Button';

export function TrackingNoticeView(props: { askFirst: boolean }) {
  const answer = (choice: TrackingChoice) => {
    chooseTracking(choice);
    setTrackingNoticeOpen(false);
  };
  return (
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
          when={props.askFirst}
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
  );
}
