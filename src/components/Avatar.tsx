// A person's picture: the uploaded avatar when there is one, otherwise a
// colored initial. Used in the nav, the profile page, and member lists.
import { Show, createSignal } from 'solid-js';

import { nameColor } from './ui/Avatar';

const SIZES = {
  xs: 'h-5 w-5 text-[9px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-24 w-24 text-3xl',
} as const;

export function Avatar(props: {
  src?: string | null;
  name?: string | null;
  email?: string | null;
  size?: keyof typeof SIZES;
  /** Whose picture it is: pointing at it opens their hover card. */
  userId?: string | null;
}) {
  // OAuth images are third-party URLs that can fail (revoked, blocked,
  // rate-limited) — a failed load falls back to the initial instead of a
  // broken-image icon. Tracked per URL so a new picture gets a fresh try.
  const [failed, setFailed] = createSignal<string | null>(null);
  const initial = () =>
    (props.name?.trim() || props.email?.split('@')[0] || '?').charAt(0).toUpperCase();
  return (
    <Show
      when={props.src && props.src !== failed() ? props.src : null}
      fallback={
        <span
          aria-hidden="true"
          data-user-id={props.userId ?? undefined}
          style={{ 'background-color': nameColor(props.name?.trim() || props.email || '?') }}
          class={`flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-orb-text ${SIZES[props.size ?? 'md']}`}
        >
          {initial()}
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
          class={`shrink-0 rounded-full object-cover ring-1 ring-neutral-200 dark:ring-neutral-700 ${SIZES[props.size ?? 'md']}`}
        />
      )}
    </Show>
  );
}
