// One part of an account or settings page: its title and what it means at the
// left, its controls beside them; under each other where there is no room. A
// line parts it from the one before; no box.
import type { JSX } from '@solidjs/web';
import type { ParentProps } from 'solid-js';

export function Section(props: ParentProps<{ title: string; hint?: JSX.Element }>) {
  return (
    <section class="@container border-t border-orb-line py-orb-6 text-orb-md text-orb-text first-of-type:border-t-0">
      <div class="grid gap-x-10 gap-y-orb-2 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <h2 class="text-orb-base font-semibold">{props.title}</h2>
          <div class="mt-orb-1 text-orb-text-2 empty:hidden">{props.hint}</div>
        </div>
        <div class="min-w-0">{props.children}</div>
      </div>
    </section>
  );
}
