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
          'inline-flex items-center gap-1 rounded-full bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400',
          props.class ?? '',
        ]}
      >
        <span class="h-1 w-1 animate-pulse rounded-full bg-indigo-500" />
        Syncing
      </span>
    </Show>
  );
}
