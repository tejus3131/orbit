// Badges. A count or "new" mark uses the accent; a tag shows its own fixed
// colour as a tint and a dot, with ordinary text so it stays readable.
import { Show, type ParentProps } from 'solid-js';

export type TagHue = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export function Badge(props: ParentProps & { hue?: TagHue }) {
  return (
    <span
      class={[
        'inline-flex items-center gap-orb-1 rounded-orb-full px-orb-2 py-0.5 text-orb-xs font-medium tabular-nums',
        props.hue ? 'text-orb-text' : 'bg-orb-accent text-orb-on-accent',
      ]}
      style={{
        'background-color': props.hue
          ? `color-mix(in oklch, var(--orb-tag-${props.hue}) 18%, transparent)`
          : undefined,
      }}
    >
      <Show when={props.hue}>
        <span
          class="size-1.5 rounded-orb-full"
          style={{ 'background-color': `var(--orb-tag-${props.hue})` }}
        />
      </Show>
      {props.children}
    </span>
  );
}
