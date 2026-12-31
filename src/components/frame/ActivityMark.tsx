// The mark in the top bar: whatever the person just started, and wherever it
// was started, it turns while that is on its way (ADR-0045). Its place is
// kept, so nothing moves when it comes. The words are the button's or the
// toast's; a screen reader hears those.
import { Show, onSettled } from 'solid-js';

import { createActivity, followActivity } from '../../lib/in-progress';
import { watchLeaving } from '../../lib/leaving';
import { OrbitMark } from '../ui/OrbitMark';

export function ActivityMark() {
  const activity = createActivity();
  onSettled(() => {
    let end: ((outcome: 'quiet') => void) | undefined;
    const unfollow = followActivity(activity);
    const unwatch = watchLeaving((leaving) => {
      end?.('quiet');
      end = leaving ? activity.begin(true) : undefined;
    });
    return () => {
      unwatch();
      unfollow();
    };
  });
  return (
    <span class="flex size-6 shrink-0 items-center justify-center" data-activity="">
      <Show when={activity.mark()}>
        {(state) => (
          <span class="orb-popin">
            <OrbitMark state={state()} size={22} />
          </span>
        )}
      </Show>
    </span>
  );
}
