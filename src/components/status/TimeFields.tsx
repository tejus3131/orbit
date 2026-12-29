// The start and the end of a status.
import { For } from 'solid-js';

import { DatePicker } from '../ui/DatePicker';
import { TimePicker } from '../ui/TimePicker';
import { dayOf } from '../ui/times';
import type { Fields } from './clear-after';

export function TimeFields(props: {
  start: Fields;
  end: Fields;
  onStart: (value: Fields) => void;
  onEnd: (value: Fields) => void;
}) {
  const today = dayOf(new Date());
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
            <span class="min-w-0 flex-1">
              <DatePicker
                label={`${row.name} day`}
                value={row.value().date}
                min={today}
                onChange={(date) => row.set({ ...row.value(), date })}
              />
            </span>
            <span class="w-28">
              <TimePicker
                label={`${row.name} time`}
                value={row.value().time}
                onChange={(time) => row.set({ ...row.value(), time })}
              />
            </span>
          </div>
        )}
      </For>
    </div>
  );
}
