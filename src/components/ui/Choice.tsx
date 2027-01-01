// Checkbox, radio and switch: native inputs with our look, each inside its
// own label so the words are part of the target.
import type { JSX } from '@solidjs/web';

import { Icon } from './Icon';
import { FOCUS } from './styles';

type ChoiceProps = {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

const ROW =
  'inline-flex min-h-6 cursor-pointer items-center gap-orb-2 text-orb-md text-orb-text ' +
  'pointer-coarse:min-h-11 has-disabled:cursor-not-allowed has-disabled:opacity-50';

export function Checkbox(
  props: Omit<ChoiceProps, 'label'> & {
    label: JSX.Element;
    /** For words that run over several lines: the box stays at the first. */
    long?: boolean;
  },
) {
  return (
    <label class={[ROW, { 'items-start! py-orb-1': props.long === true }]}>
      <span class={['relative inline-flex size-4 shrink-0', { 'mt-0.5': props.long === true }]}>
        <input
          type="checkbox"
          data-orb=""
          checked={props.checked}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.currentTarget.checked)}
          class={[
            'peer size-4 appearance-none rounded-orb-xs border-2 border-orb-text-3 bg-orb-surface',
            'checked:border-orb-accent-strong checked:bg-orb-accent',
            FOCUS,
          ]}
        />
        <span class="pointer-events-none absolute inset-0 hidden items-center justify-center text-orb-on-accent peer-checked:flex">
          <Icon name="check" />
        </span>
      </span>
      {props.label}
    </label>
  );
}

export function Radio(props: ChoiceProps & { name: string }) {
  return (
    <label class={ROW}>
      <input
        type="radio"
        data-orb=""
        name={props.name}
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        class={[
          'size-4 appearance-none rounded-orb-full border-2 border-orb-text-3 bg-orb-surface',
          'checked:border-[5px] checked:border-orb-accent-strong',
          FOCUS,
        ]}
      />
      {props.label}
    </label>
  );
}

export function Switch(props: ChoiceProps) {
  return (
    <label class={ROW}>
      <span class="relative inline-flex h-5 w-9">
        <input
          type="checkbox"
          role="switch"
          data-orb=""
          checked={props.checked}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.currentTarget.checked)}
          class={[
            'peer h-5 w-9 appearance-none rounded-orb-full border border-orb-text-3 bg-orb-bg-2',
            'checked:border-orb-accent-strong checked:bg-orb-accent',
            FOCUS,
          ]}
        />
        <span
          class={[
            'pointer-events-none absolute left-1 top-1 size-3 rounded-orb-full bg-orb-text-3',
            'transition-[translate] duration-orb-1 ease-orb-move',
            'peer-checked:translate-x-4 peer-checked:bg-orb-on-accent',
          ]}
        />
      </span>
      {props.label}
    </label>
  );
}
