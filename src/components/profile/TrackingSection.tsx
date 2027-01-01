// What Orbit records about the person, and the switch for their account.
import { Show } from 'solid-js';

import { USAGE_DATA } from '../../lib/nav/addresses';
import { trackingChoice } from '../../lib/tracking-choice';
import { TrackingSwitch } from '../TrackingSwitch';
import { Section } from './Section';

export function TrackingSection() {
  return (
    <Section
      title="Usage recording"
      hint={
        <>
          With your yes we record how you use Orbit, with your name, to make it better: pages,
          clicks, errors and the screen with all text hidden. What you write is never sent, and we
          never sell it. Without it, everything works the same.{' '}
          <a href={USAGE_DATA} class="underline underline-offset-2 hover:text-orb-text">
            What we record
          </a>
        </>
      }
    >
      <Show when={trackingChoice() !== undefined}>
        <div class="mt-orb-3">
          <TrackingSwitch />
        </div>
      </Show>
    </Section>
  );
}
