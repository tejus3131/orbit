// What Orbit records about the person, and the switch for this browser.
import { Show } from 'solid-js';

import { PRIVACY } from '../../lib/nav/addresses';
import { trackingChoice } from '../../lib/tracking-choice';
import { TrackingSwitch } from '../TrackingSwitch';
import { Section } from './Section';

export function TrackingSection() {
  return (
    <Section title="Usage recording">
      <p class="text-orb-text-2">
        Orbit is free, and in return we record how it is used: pages, clicks, errors and screen
        recordings with all text hidden. What you write is never sent.{' '}
        <a href={PRIVACY} class="underline underline-offset-2 hover:text-orb-text">
          What we record
        </a>
      </p>
      <Show when={trackingChoice() !== undefined}>
        <div class="mt-orb-3">
          <TrackingSwitch />
        </div>
      </Show>
    </Section>
  );
}
