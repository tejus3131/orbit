// The per-item pending marker (#146): one badge everywhere the engine
// already knows an item's write is in flight — the card face, a chat
// message, a comment. It resolves (disappears) when the op's echo
// retires; a parked op keeps it up, which is the point: pending must
// never look synced.
import { Show } from 'solid-js';

export function PendingBadge(props: { when: boolean; class?: string }) {
  return (
    <Show when={props.when}>
      <span
        title="Syncing — will save when you're back online"
        class={[
          'inline-flex items-center gap-1 rounded-orb-full bg-orb-bg-2 px-1.5 py-0.5 text-orb-xs font-medium text-orb-text-2',
          props.class ?? '',
        ]}
      >
        <span class="size-1 animate-pulse rounded-orb-full bg-orb-info" />
        Syncing
      </span>
    </Show>
  );
}
