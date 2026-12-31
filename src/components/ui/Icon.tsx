// The one icon component (ADR-0035): Phosphor duotone, in the current text
// colour. Give `label` when the icon carries meaning on its own; without it
// the icon is decoration and hidden from screen readers.
import { ICON_PATHS, type IconName } from './icon-paths';

export function Icon(props: { name: IconName; size?: 12 | 16 | 20 | 32; label?: string }) {
  return (
    <svg
      viewBox="0 0 256 256"
      width={props.size ?? 16}
      height={props.size ?? 16}
      fill="currentColor"
      class="shrink-0"
      role={props.label ? 'img' : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : 'true'}
    >
      <path opacity="0.2" d={ICON_PATHS[props.name][1]} />
      <path d={ICON_PATHS[props.name][0]} />
    </svg>
  );
}
