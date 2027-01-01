import { Icon } from './ui/Icon';

export const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const;

const TONE: Record<string, string> = {
  urgent: 'text-orb-danger',
  high: 'text-orb-warning',
  medium: 'text-orb-info',
  low: 'text-orb-text-2',
};

/** The colour of a priority, wherever it shows. */
export const priorityTone = (priority: string) => TONE[priority] ?? TONE.low!;

/** Priority as a flag and its word (shared by the board, drawer and search):
 *  the word carries the meaning, the colour only helps (#264). */
export function PriorityPill(props: { priority: string; size?: 'sm' | 'md' }) {
  return (
    <span
      data-priority={props.priority}
      class={`inline-flex items-center gap-orb-1 font-medium capitalize ${
        props.size === 'md' ? 'text-orb-md' : 'text-orb-xs'
      } ${priorityTone(props.priority)}`}
    >
      <Icon name="flag" />
      {props.priority}
    </span>
  );
}
