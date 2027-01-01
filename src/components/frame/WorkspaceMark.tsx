// A workspace as a picture: its initials on the colour of its name.
import { nameColor } from '../ui/name-color';

const SIZE = { sm: 'size-6 text-[10px]', md: 'size-7 text-orb-xs', lg: 'size-10 text-orb-base' };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]!.toUpperCase())
    .join('');

export function WorkspaceMark(props: { name: string; size?: keyof typeof SIZE }) {
  return (
    <span
      aria-hidden="true"
      class={[
        'inline-flex shrink-0 items-center justify-center rounded-orb-sm font-semibold text-orb-text',
        SIZE[props.size ?? 'sm'],
      ]}
      style={{ 'background-color': nameColor(props.name) }}
    >
      {initials(props.name)}
    </span>
  );
}
