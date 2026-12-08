// The shared UI primitives — the frozen token layer's first consumers
// (docs/standards/design-system.md, ADR-16). Production surfaces and the developer
// playground import the SAME implementations; nothing here hardcodes a
// color, spacing, radius, or motion value — every one reads an --orb-*
// token through its Tailwind mapping.
import type { ParentProps } from 'solid-js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const VARIANT: Record<ButtonVariant, string> = {
  // 60/30/10 discipline: the accent appears on primary actions only.
  primary:
    'bg-orb-accent text-orb-on-accent hover:bg-orb-accent-hover disabled:hover:bg-orb-accent',
  secondary:
    'bg-orb-bg-1 text-orb-text border border-orb-line hover:bg-orb-bg-2 disabled:hover:bg-orb-bg-1',
  ghost: 'bg-transparent text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text',
  danger: 'bg-orb-danger-solid text-orb-on-solid hover:opacity-90',
};

const SIZE: Record<ButtonSize, string> = {
  sm: 'px-orb-2 py-orb-1 text-orb-xs',
  md: 'px-orb-3 py-orb-1 text-orb-md',
};

export function Button(
  props: ParentProps & {
    variant?: ButtonVariant;
    size?: ButtonSize;
    disabled?: boolean;
    type?: 'button' | 'submit';
    onClick?: () => void;
  },
) {
  return (
    <button
      type={props.type ?? 'button'}
      disabled={props.disabled ?? false}
      onClick={() => props.onClick?.()}
      class={[
        'inline-flex items-center justify-center gap-orb-1 rounded-orb-sm font-medium',
        'transition-colors duration-orb-1 ease-orb-out',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orb-accent-strong',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANT[props.variant ?? 'primary'],
        SIZE[props.size ?? 'md'],
      ]}
    >
      {props.children}
    </button>
  );
}
