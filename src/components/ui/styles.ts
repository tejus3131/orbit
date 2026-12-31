// Class strings several primitives share, so one change reaches them all.

export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orb-accent-strong';

/** Text-like form controls: input, textarea, select. 16px on touch screens
 *  so phones don't zoom into the field. */
export const CONTROL =
  'w-full rounded-orb-sm border bg-orb-surface px-orb-3 text-orb-md text-orb-text ' +
  'placeholder:text-orb-text-3 pointer-coarse:min-h-11 pointer-coarse:text-base ' +
  `disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;

/** The same control where its value is what you read (a `Property`): no box
 *  until the pointer or the keyboard is on it. */
export const CONTROL_QUIET =
  'rounded-orb-sm border border-transparent bg-transparent px-orb-2 text-orb-md text-orb-text ' +
  'placeholder:text-orb-text-3 hover:bg-orb-bg-2 pointer-coarse:min-h-11 pointer-coarse:text-base ' +
  `disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
