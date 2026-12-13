// Waiting. Show a skeleton only on a cold load that takes over 200ms, and a
// spinner only for something that takes over a second.

export function Spinner(props: { label?: string }) {
  return (
    <span
      role="status"
      aria-label={props.label ?? 'Working'}
      class="inline-block size-4 animate-spin rounded-orb-full border-2 border-orb-line-2 border-t-orb-text-2"
    />
  );
}

export function Skeleton(props: { class?: string }) {
  return (
    <div
      aria-hidden="true"
      class={['orb-pulse rounded-orb-sm bg-orb-bg-2', props.class ?? 'h-4 w-full']}
    />
  );
}
