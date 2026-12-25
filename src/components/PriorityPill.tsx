import { Icon } from './ui/Icon';

/** Priority as a flag and its word (shared by the board, drawer and search):
 *  the word carries the meaning, the colour only helps (#264). */
export function PriorityPill(props: { priority: string }) {
  const tone: Record<string, string> = {
    urgent: 'text-orb-danger',
    high: 'text-orb-warning',
    medium: 'text-orb-info',
    low: 'text-orb-text-2',
  };
  return (
    <span
      data-priority={props.priority}
      class={`inline-flex items-center gap-orb-1 text-orb-xs font-medium capitalize ${
        tone[props.priority] ?? tone.low
      }`}
    >
      <Icon name="flag" />
      {props.priority}
    </span>
  );
}
