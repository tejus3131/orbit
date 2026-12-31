// The heading of a part of a page or a panel, with what you can do to it at the
// right. Sentence case, one size, everywhere.
import type { JSX } from '@solidjs/web';

export function SectionTitle(props: { children: JSX.Element; actions?: JSX.Element }) {
  return (
    <div class="mb-orb-2 flex min-h-(--orb-control-md) items-center justify-between gap-orb-3">
      <h2 class="min-w-0 truncate text-orb-base font-semibold text-orb-text">{props.children}</h2>
      <div class="flex shrink-0 items-center gap-orb-1">{props.actions}</div>
    </div>
  );
}
