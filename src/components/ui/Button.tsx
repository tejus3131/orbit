// The shared buttons. Production surfaces and the developer playground
// import the SAME implementations; every value comes from an --orb-* token
// (docs/standards/design-system.md).
import type { JSX } from '@solidjs/web';
import { omit } from 'solid-js';

import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { FOCUS } from './styles';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT: Record<ButtonVariant, string> = {
  // The accent is for the main action of a place, and nothing else.
  primary:
    'bg-orb-accent text-orb-on-accent hover:bg-orb-accent-hover active:bg-orb-accent-pressed disabled:hover:bg-orb-accent',
  secondary:
    'border border-orb-line-2 bg-orb-surface text-orb-text hover:bg-orb-bg-2 active:bg-orb-sel disabled:hover:bg-orb-surface',
  ghost:
    'bg-transparent text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text active:bg-orb-sel aria-pressed:bg-orb-sel aria-pressed:text-orb-text',
  danger: 'bg-orb-danger-solid text-orb-on-solid hover:brightness-110 active:brightness-95',
};

const SIZE: Record<ButtonSize, string> = {
  sm: 'h-(--orb-control-sm) px-orb-2 text-orb-sm',
  md: 'h-(--orb-control-md) px-orb-3 text-orb-md',
  lg: 'h-(--orb-control-lg) px-orb-4 text-orb-base',
};

const BASE = [
  'inline-flex shrink-0 items-center justify-center gap-orb-1 rounded-orb-sm font-medium',
  'pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-50',
  FOCUS,
].join(' ');

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return `${BASE} ${VARIANT[variant]} ${SIZE[size]}`;
}

type ButtonProps = Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'class'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** What it does is under way: the mark turns in it, and it takes no press. */
  busy?: boolean;
};

export function Button(props: ButtonProps) {
  const rest = omit(props, 'variant', 'size', 'type', 'children', 'busy', 'disabled');
  return (
    <button
      {...rest}
      type={props.type ?? 'button'}
      disabled={props.disabled || props.busy}
      aria-busy={props.busy ? 'true' : undefined}
      class={buttonClass(props.variant, props.size)}
    >
      {props.children}
    </button>
  );
}

/** A button that is only an icon. `label` is its accessible name. */
export function IconButton(
  props: Omit<ButtonProps, 'children' | 'busy'> & { icon: IconName; label: string },
) {
  const rest = omit(props, 'variant', 'size', 'type', 'icon', 'label');
  return (
    <button
      {...rest}
      type={props.type ?? 'button'}
      aria-label={props.label}
      class={[
        buttonClass(props.variant ?? 'ghost', props.size),
        'aspect-square px-0 pointer-coarse:min-w-11',
      ]}
    >
      <Icon name={props.icon} />
    </button>
  );
}
