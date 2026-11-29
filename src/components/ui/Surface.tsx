// The shared surface primitives — the elevation budget (two levels,
// "felt not seen") and the raised-surface rhythm. Cards, drawers, and
// popovers all come from these; the P2 elevation experiment renders
// Surface with and without the shadow.
import type { ParentProps } from 'solid-js';

export type SurfaceTone = 'raised' | 'well' | 'page';

const TONE: Record<SurfaceTone, string> = {
  raised: 'bg-orb-bg-1 border border-orb-line shadow-orb-1',
  well: 'bg-orb-bg-2',
  page: 'bg-orb-bg border border-orb-line',
};

const RADIUS: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'rounded-orb-sm',
  md: 'rounded-orb-md',
  lg: 'rounded-orb-lg',
};

export function Surface(
  props: ParentProps & {
    tone?: SurfaceTone;
    /** Elevation off = the P2 flat-card experiment's ground truth. */
    flat?: boolean;
    radius?: 'sm' | 'md' | 'lg';
  },
) {
  return (
    <div
      class={[
        TONE[props.tone ?? 'raised'],
        RADIUS[props.radius ?? 'md'],
        // The P2 axis: flat vs elevated cards, both from the same tokens.
        props.flat ? 'shadow-none' : '',
      ]}
    >
      {props.children}
    </div>
  );
}
