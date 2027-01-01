// One tag chip — the L5 worked example from docs/architecture/layers/l5-views.md: the
// name resolves from the entity store (L2), so a rename re-renders every
// chip in the same frame it lands, with zero refetches. The chip has no
// idea how the name arrived — that is the whole point.
//
// `fallbackName` covers the two moments the store cannot have the row
// yet: a cold paint before any snapshot carrying the tag has merged, and
// SSR of a cache miss. It is a display fallback, never a second source
// of truth — the store wins the moment it has the row.
import type { JSX } from '@solidjs/web';

import { Show } from 'solid-js';

import type { TagHue } from './ui/Badge';
import { useEntities } from '../lib/entity-store';
import { FOCUS } from './ui/styles';

const FACE =
  'inline-flex items-center gap-orb-1 rounded-orb-xs bg-orb-bg-2 px-1.5 py-0.5 text-orb-xs font-medium text-orb-text';
const DRAWER =
  'inline-flex min-h-6 max-w-full items-center gap-orb-1 rounded-orb-xs bg-orb-bg-2 px-1.5 text-orb-sm font-medium text-orb-text';

/** A tag keeps one of the eight hues for life, picked from its id. */
export function tagHue(tagId: string): TagHue {
  let sum = 0;
  for (const char of tagId) sum += char.charCodeAt(0);
  return ((sum % 8) + 1) as TagHue;
}

export function TagChip(props: {
  tagId: string;
  fallbackName?: string;
  /** `face` (card faces, backlink rows) or `drawer` (the card drawer's
   * removable chips — carries the remove button as children). */
  variant?: 'face' | 'drawer';
  /** Makes the name a link to the tag's page. */
  href?: string;
  children?: JSX.Element;
}) {
  const entities = useEntities();
  const name = () => entities.tagById(props.tagId)?.name ?? props.fallbackName ?? 'tag';
  return (
    <span data-tag-id={props.tagId} class={props.variant === 'drawer' ? DRAWER : FACE}>
      <span
        aria-hidden="true"
        class="size-1.5 shrink-0 rounded-orb-full"
        style={{ 'background-color': `var(--orb-tag-${tagHue(props.tagId)})` }}
      />
      <Show when={props.href} fallback={<span class="truncate">#{name()}</span>}>
        <a href={props.href} class={`truncate rounded-orb-xs hover:underline ${FOCUS}`}>
          #{name()}
        </a>
      </Show>
      {props.children}
    </span>
  );
}
