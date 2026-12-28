import { Show } from 'solid-js';

import { chooseTracking, setTrackingNoticeOpen, trackingChoice } from '../lib/tracking-choice';
import { Switch } from './ui/Choice';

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
