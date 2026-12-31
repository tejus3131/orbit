// The native select, styled: the platform's own list works with keyboard,
// screen reader and phone without any code of ours.
import type { JSX } from '@solidjs/web';
import { For, Show, omit } from 'solid-js';

import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { CONTROL, CONTROL_QUIET } from './styles';

export function Select(
  props: Omit<JSX.SelectHTMLAttributes<HTMLSelectElement>, 'class' | 'onChange' | 'value'> & {
    value: string;
    options: readonly { value: string; label: string }[];
    /** No box at rest, and as wide as its value: for a `Property`. */
    quiet?: boolean;
    /** A picture before the value, and the colour of both. */
    icon?: IconName;
    tone?: string;
    onChange: (value: string) => void;
  },
) {
  const rest = omit(props, 'value', 'options', 'onChange', 'quiet', 'icon', 'tone');
  return (
    <span
      data-quiet={props.quiet ? '' : undefined}
      class={['relative', props.quiet ? 'inline-block max-w-full' : 'block', props.tone]}
    >
      <Show when={props.icon}>
        {(name) => (
          <span class="pointer-events-none absolute inset-y-0 left-orb-2 flex items-center">
            <Icon name={name()} />
          </span>
        )}
      </Show>
      <select
        {...rest}
        data-orb=""
        value={props.value}
        onChange={(event) => {
          const select = event.currentTarget;
          props.onChange(select.value);
          // It shows the value it is given: a choice that is refused, or asked
          // about first, must not look as if it was made.
          select.value = props.value;
        }}
        class={[
          'h-(--orb-control-md) appearance-none pr-orb-6!',
          { 'pl-[30px]!': !!props.icon, 'text-inherit!': !!props.tone },
          props.quiet
            ? `${CONTROL_QUIET} field-sizing-content max-w-full`
            : `${CONTROL} border-orb-line-2`,
        ]}
      >
        <For each={props.options}>
          {(option) => (
            <option
              value={option.value}
              class="bg-orb-surface text-orb-text"
              selected={option.value === props.value}
            >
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
