// Extracted from the playground component registry (card #137): the
// catalogue's shared layout primitives. A panel is its own module so
// the registry stays a wiring file (L5 rule 6); the JSX is the
// registry's, verbatim.

import type { JSX } from '@solidjs/web';

/** A labelled row of examples — the catalogue's one layout idea:
 * comparable variants side by side under the same fixture + viewport. */
export function Row(props: { label: string; children: JSX.Element }) {
  return (
    <section class="mb-8">
      <h3 class="mb-2 text-orb-xs font-semibold uppercase tracking-wider text-orb-text-3">
        {props.label}
      </h3>
      <div class="flex flex-wrap items-center gap-3 rounded-orb-md bg-orb-bg p-4">
        {props.children}
      </div>
    </section>
  );
}

/** Light and dark side by side — the tokens override on the .dark
 *  subtree, so both themes render in one viewport without touching the
 *  user's own theme choice. The child is a RENDER FUNCTION: Solid
 *  creates JSX children once, and mounting those same nodes twice would
 *  move them into the second panel (the light panel would render
 *  empty) — calling the function per panel builds each side its own
 *  nodes. */
export function ThemePair(props: { children: () => JSX.Element }) {
  return (
    <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div class="light rounded-orb-md bg-orb-bg p-4 text-orb-text">{props.children()}</div>
      <div class="dark rounded-orb-md bg-orb-bg p-4 text-orb-text">{props.children()}</div>
    </div>
  );
}
