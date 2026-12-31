// A priority and the way to change it: its flag and colour, as on the card.
import { Show } from 'solid-js';

import { PRIORITIES, PriorityPill, priorityTone } from '../PriorityPill';
import { Select } from '../ui/Select';

const OPTIONS = [
  { value: '', label: 'None' },
  ...PRIORITIES.map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) })),
];

export function PrioritySelect(props: {
  value: string;
  canEdit: boolean;
  onChange: (priority: string) => void;
}) {
  return (
    <Show
      when={props.canEdit}
      fallback={
        <Show when={props.value} fallback={<span class="text-orb-text-2">None</span>}>
          <PriorityPill priority={props.value} size="md" />
        </Show>
      }
    >
      <Select
        quiet
        aria-label="Priority"
        icon={props.value ? 'flag' : undefined}
        tone={props.value ? `font-medium ${priorityTone(props.value)}` : 'text-orb-text-2'}
        value={props.value}
        options={OPTIONS}
        onChange={props.onChange}
      />
    </Show>
  );
}
