// Extracted from the profile route (card #137): the shared section
// frame — the rounded card with the uppercase title every profile
// panel renders inside. Kept beside the panels it frames.
import type { JSX } from '@solidjs/web';

export function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
      <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">{props.title}</h2>
      <div class="mt-4">{props.children}</div>
    </section>
  );
}
