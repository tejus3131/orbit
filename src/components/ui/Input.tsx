// The shared input primitive — the token layer's baseline form control.
// New surfaces and the playground use this so form controls and their
// focus wells come from one place.
import { Show, type ParentProps } from 'solid-js';

export function Input(
  props: ParentProps & {
    value?: string;
    placeholder?: string;
    invalid?: boolean;
    disabled?: boolean;
    onInput?: (value: string) => void;
  },
) {
  return (
    <input
      value={props.value ?? ''}
      placeholder={props.placeholder}
      disabled={props.disabled ?? false}
      onInput={(event) => props.onInput?.(event.currentTarget.value)}
      aria-invalid={props.invalid ? 'true' : undefined}
      class={[
        'w-full rounded-orb-sm border bg-orb-bg-1 px-orb-3 py-orb-2 text-orb-md text-orb-text outline-none',
        'placeholder:text-orb-text-3 transition-colors duration-orb-1 ease-orb-out',
        'focus:border-orb-accent-strong focus:ring-2 focus:ring-orb-accent-strong',
        'disabled:cursor-not-allowed disabled:opacity-50',
        props.invalid ? 'border-orb-danger' : 'border-orb-line',
      ]}
    />
  );
}

/** A labeled field wrapper — the form rhythm (label, control, hint). */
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
