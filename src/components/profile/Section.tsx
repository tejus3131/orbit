// One part of an account or settings page: a title, what it means, its
// controls. A line parts it from the one before; no box.
import type { ParentProps } from 'solid-js';
import { Show } from 'solid-js';

export function Section(props: ParentProps<{ title: string; hint?: string }>) {
  return (
    <section class="border-t border-orb-line py-orb-5 text-orb-md text-orb-text first-of-type:border-t-0">
      <h2 class="text-orb-base font-semibold">{props.title}</h2>
      <Show when={props.hint}>
        <p class="text-orb-text-2">{props.hint}</p>
      </Show>
      <div class="mt-orb-2">{props.children}</div>
    </section>
  );
}
