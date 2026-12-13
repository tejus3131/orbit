// The shared surfaces: a card (level 1), a well, and the page. Menus and
// dialogs bring their own level.
import type { ParentProps } from 'solid-js';

export type SurfaceTone = 'raised' | 'well' | 'page';

const TONE: Record<SurfaceTone, string> = {
  raised: 'bg-orb-surface border border-orb-line shadow-orb-1',
  well: 'bg-orb-bg-1',
  page: 'bg-orb-bg border border-orb-line',
};

const RADIUS: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'rounded-orb-sm',
  md: 'rounded-orb-md',
  lg: 'rounded-orb-lg',
};

export function Surface(props: ParentProps & { tone?: SurfaceTone; radius?: 'sm' | 'md' | 'lg' }) {
  return (
    <div class={['text-orb-text', TONE[props.tone ?? 'raised'], RADIUS[props.radius ?? 'md']]}>
      {props.children}
    </div>
  );
}
