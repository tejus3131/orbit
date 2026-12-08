// A page in the middle of the frame: it scrolls itself, and back returns to
// where it was (ADR-0036).
import type { JSX } from '@solidjs/web';

const WIDTHS = { '2xl': 'max-w-2xl', '3xl': 'max-w-3xl', '4xl': 'max-w-4xl', '5xl': 'max-w-5xl' };

export function Page(props: { width?: keyof typeof WIDTHS; children: JSX.Element }) {
  return (
    <main data-scroll-area="main">
      <div class={`mx-auto px-4 py-8 ${WIDTHS[props.width ?? '3xl']}`}>{props.children}</div>
    </main>
  );
}
