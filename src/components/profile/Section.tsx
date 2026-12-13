// The frame every account panel renders inside: one quiet card, a title
// in sentence case. Kept beside the panels it frames.
import type { JSX } from '@solidjs/web';

export function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="rounded-orb-lg border border-orb-line bg-orb-surface p-orb-5 text-orb-md text-orb-text">
      <h2 class="text-orb-lg font-semibold">{props.title}</h2>
      <div class="mt-orb-3">{props.children}</div>
    </section>
  );
}
