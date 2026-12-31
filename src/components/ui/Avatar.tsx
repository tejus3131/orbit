// A person or team as a picture, or initials on a fixed colour picked from
// the name (the same colour everywhere, never the workspace hue).
import { Show } from 'solid-js';

const SIZE = {
  20: 'size-5 text-[9px]',
  24: 'size-6 text-[10px]',
  32: 'size-8 text-orb-sm',
  64: 'size-16 text-orb-xl',
} as const;

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '?';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** The colour a name always gets, wherever it is drawn. */
export function nameColor(name: string): string {
  let sum = 0;
  for (const char of name) sum += char.codePointAt(0) ?? 0;
  return `color-mix(in oklch, var(--orb-tag-${(sum % 8) + 1}) 35%, var(--orb-surface))`;
}

export function Avatar(props: { name: string; src?: string; size?: keyof typeof SIZE }) {
  return (
    <span
      role="img"
      aria-label={props.name}
      title={props.name}
      class={[
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-orb-full font-semibold text-orb-text',
        SIZE[props.size ?? 24],
      ]}
      style={{ 'background-color': nameColor(props.name) }}
    >
      <Show when={props.src} fallback={initials(props.name)}>
        {(src) => <img src={src()} alt="" class="size-full object-cover" />}
      </Show>
    </span>
  );
}
