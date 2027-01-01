// A page in the middle of the frame: it scrolls itself, and back returns to
// where it was (ADR-0036). Every page has the same width and the same first
// line, so going from one to another moves nothing (ADR-0061).
import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';

export function Page(props: {
  children: JSX.Element;
  /** Stays at the bottom of the window when the page is short. */
  foot?: JSX.Element;
}) {
  return (
    <main data-scroll-area="main">
      <div class="mx-auto flex min-h-full max-w-5xl flex-col px-4 pt-8 pb-6">
        {/* No item of the column: what is in it keeps its own margins. */}
        <div class="min-w-0 pb-4">{props.children}</div>
        <Show when={props.foot}>
          <div class="mt-auto">{props.foot}</div>
        </Show>
      </div>
    </main>
  );
}
