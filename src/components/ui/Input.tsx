// Text fields and their label. `data-orb` keeps the old global form styles
// (app.css) off these controls until every screen has moved.
import type { JSX } from '@solidjs/web';
import { Show, omit, type ParentProps } from 'solid-js';

import { CONTROL } from './styles';

export function Input(
  props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'class' | 'onInput' | 'value'> & {
    value?: string;
    invalid?: boolean;
    onInput?: (value: string) => void;
  },
) {
  const rest = omit(props, 'value', 'invalid', 'onInput');
  return (
    <input
      {...rest}
      data-orb=""
      value={props.value ?? ''}
      onInput={(event) => props.onInput?.(event.currentTarget.value)}
      aria-invalid={props.invalid ? 'true' : undefined}
      class={[
        CONTROL,
        'h-(--orb-control-md)',
        props.invalid ? 'border-orb-danger' : 'border-orb-line-2',
      ]}
    />
  );
}

export function Textarea(
  props: Omit<JSX.TextareaHTMLAttributes<HTMLTextAreaElement>, 'class' | 'onInput' | 'value'> & {
    value?: string;
    invalid?: boolean;
    onInput?: (value: string) => void;
  },
) {
  const rest = omit(props, 'value', 'invalid', 'onInput', 'rows');
  return (
    <textarea
      {...rest}
      data-orb=""
      rows={props.rows ?? 3}
      value={props.value ?? ''}
      onInput={(event) => props.onInput?.(event.currentTarget.value)}
      aria-invalid={props.invalid ? 'true' : undefined}
      class={[CONTROL, 'py-orb-2', props.invalid ? 'border-orb-danger' : 'border-orb-line-2']}
    />
  );
}

/** A labelled field: label, control, hint. */
export function Field(props: ParentProps & { label: string; hint?: string }) {
  return (
    <label class="block">
      <span class="mb-1 block text-orb-xs font-medium text-orb-text-2">{props.label}</span>
      {props.children}
      <Show when={props.hint}>
        <span class="mt-1 block text-orb-xs text-orb-text-3">{props.hint}</span>
      </Show>
    </label>
  );
}
