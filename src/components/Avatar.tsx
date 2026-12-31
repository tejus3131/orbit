// A person's picture: the uploaded avatar when there is one, otherwise a
// coloured initials. Used in the nav, the profile page, and member lists.
import { Show, createSignal } from 'solid-js';

import { nameColor } from './ui/name-color';

const SIZES = {
  xs: 'size-5 text-[9px]',
  sm: 'size-7 text-orb-xs',
  md: 'size-9 text-orb-sm',
  lg: 'size-24 text-orb-2xl',
} as const;

/** First and last word, as in ui/Avatar. */
function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words.at(-1)![0] : '')).toUpperCase();
}

export function Avatar(props: {
  src?: string | null;
  name?: string | null;
  email?: string | null;
  size?: keyof typeof SIZES;
  /** Whose picture it is: pointing at it opens their hover card. */
  userId?: string | null;
}) {
  // OAuth images are third-party URLs that can fail (revoked, blocked,
  // rate-limited) — a failed load falls back to the initials instead of a
  // broken-image icon. Tracked per URL so a new picture gets a fresh try.
  const [failed, setFailed] = createSignal<string | null>(null);
  return (
    <Show
      when={props.src && props.src !== failed() ? props.src : null}
      fallback={
        <span
          aria-hidden="true"
          data-user-id={props.userId ?? undefined}
          style={{ 'background-color': nameColor(props.name?.trim() || props.email || '?') }}
          class={`flex shrink-0 select-none items-center justify-center rounded-orb-full font-semibold text-orb-text ${SIZES[props.size ?? 'md']}`}
        >
          {initials(props.name?.trim() || props.email?.split('@')[0] || '?')}
        </span>
      }
    >
      {(src) => (
        <img
          src={src()}
          data-user-id={props.userId ?? undefined}
          alt={props.name ?? props.email ?? 'Avatar'}
          // Anonymous CORS puts the fetch in cors mode, so the service
          // worker's image cache can store it (opaque responses can't be
          // validated — see public/sw.js). Supabase storage serves
          // Access-Control-Allow-Origin: * on public objects.
          crossorigin="anonymous"
          // Google's image host rejects some referrers; nothing here needs one.
          referrerpolicy="no-referrer"
          onError={() => setFailed(src())}
          class={`shrink-0 rounded-orb-full object-cover ${SIZES[props.size ?? 'md']}`}
        />
      )}
    </Show>
  );
}
