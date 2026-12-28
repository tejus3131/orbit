// The start and the end of a status. The platform's own date and time pickers:
// they work with keyboard, screen reader and phone without any code of ours.
import { For } from 'solid-js';

import { CONTROL } from '../ui/styles';
import type { Fields } from './clear-after';

export function TimeFields(props: {
  start: Fields;
  end: Fields;
  onStart: (value: Fields) => void;
  onEnd: (value: Fields) => void;
}) {
  const rows = [
    { name: 'Start', value: () => props.start, set: (value: Fields) => props.onStart(value) },
    { name: 'End', value: () => props.end, set: (value: Fields) => props.onEnd(value) },
  ];
  return (
    <div class="flex flex-col gap-orb-2">
      <For each={rows}>
        {(row) => (
          <div class="flex flex-wrap items-center gap-x-orb-2 gap-y-orb-1">
            <span class="w-full shrink-0 text-orb-sm text-orb-text-2 sm:w-10">{row.name}</span>
            <input
              type="date"
              data-orb=""
              aria-label={`${row.name} day`}
              class={[CONTROL, 'h-(--orb-control-md) min-w-0 flex-1 border-orb-line-2 px-orb-2!']}
              value={row.value().date}
              onInput={(event) => row.set({ ...row.value(), date: event.currentTarget.value })}
            />
            <input
              type="time"
              data-orb=""
              aria-label={`${row.name} time`}
              class={[CONTROL, 'h-(--orb-control-md) max-w-32 min-w-0 border-orb-line-2 px-orb-2!']}
              value={row.value().time}
              onInput={(event) => row.set({ ...row.value(), time: event.currentTarget.value })}
            />
          </div>
        )}
      </For>
    </div>
  );
}
