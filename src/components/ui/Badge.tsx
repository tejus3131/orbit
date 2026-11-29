// The shared badge/chip primitives — tag hues are perceptually even
// (8 fixed L/C hues; the playground can show the whole chip set).
import type { ParentProps } from 'solid-js';

const TAG_VARS = [
  'text-orb-tag-1',
  'text-orb-tag-2',
  'text-orb-tag-3',
  'text-orb-tag-4',
  'text-orb-tag-5',
  'text-orb-tag-6',
  'text-orb-tag-7',
  'text-orb-tag-8',
] as const;

export function Badge(props: ParentProps & { hue?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 }) {
  return (
    <span
      class={`inline-flex items-center rounded-orb-full px-orb-2 py-0.5 text-orb-xs font-medium
        ${TAG_VARS[(props.hue ?? 1) - 1]}`}
      style={{
        'background-color': `color-mix(in oklch, var(--orb-tag-${props.hue ?? 1}) 18%, transparent)`,
      }}
    >
      {props.children}
    </span>
  );
}
