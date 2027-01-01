// The mark in the top bar: the way Home from everywhere. Whatever the person
// just started, and wherever it was started, it turns while that is on its way
// (ADR-0045). The words are the button's or the
// toast's; a screen reader hears those.
import { onSettled } from 'solid-js';

import { createActivity, followActivity } from '../../lib/in-progress';
import { watchLeaving } from '../../lib/leaving';
import { HOME } from '../../lib/nav/addresses';
import { OrbitMark } from '../ui/OrbitMark';
import { FOCUS } from '../ui/styles';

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
    <a
      href={HOME}
      aria-label="Home"
      title="Home  G H"
      data-activity=""
      class={`flex size-8 shrink-0 items-center justify-center rounded-orb-sm hover:bg-orb-bg-2 pointer-coarse:size-11 ${FOCUS}`}
    >
      <OrbitMark state={activity.mark() ?? 'still'} size={24} />
    </a>
  );
}
