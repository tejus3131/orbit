// The native select, styled: the platform's own list works with keyboard,
// screen reader and phone without any code of ours.
import type { JSX } from '@solidjs/web';
import { For, omit } from 'solid-js';

import { Icon } from './Icon';
import { CONTROL } from './styles';

export function Select(
  props: Omit<JSX.SelectHTMLAttributes<HTMLSelectElement>, 'class' | 'onChange' | 'value'> & {
    value: string;
    options: readonly { value: string; label: string }[];
    onChange: (value: string) => void;
  },
) {
  const rest = omit(props, 'value', 'options', 'onChange');
  return (
    <span class="relative block">
      <select
        {...rest}
        data-orb=""
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        class={[CONTROL, 'h-(--orb-control-md) appearance-none border-orb-line-2 pr-orb-6']}
      >
        <For each={props.options}>
          {(option) => (
            <option value={option.value} selected={option.value === props.value}>
              {option.label}
            </option>
          )}
        </For>
      </select>
      <span class="pointer-events-none absolute inset-y-0 right-orb-2 flex items-center text-orb-text-2">
        <Icon name="caret-down" />
      </span>
    </span>
  );
}
