// A short hint on hover or keyboard focus: the name and the key. `children`
// receives the id to put in the control's aria-describedby.
import type { JSX } from '@solidjs/web';
import { Show, createSignal, createUniqueId } from 'solid-js';

export function Tooltip(props: {
  text: string;
  keys?: string;
  /** Starts at the control's own edge, for the first ones in a panel that
   *  would cut it off. */
  align?: 'start';
  children: (describedBy: string) => JSX.Element;
}) {
  const id = createUniqueId();
  // Esc must be able to put it away without moving the pointer.
  const [dismissed, setDismissed] = createSignal(false);
  return (
    <span
      class="group relative inline-flex"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setDismissed(true);
      }}
      onPointerLeave={() => setDismissed(false)}
      onFocusOut={() => setDismissed(false)}
    >
      {props.children(id)}
      <span
        id={id}
        role="tooltip"
        class={[
          'pointer-events-none invisible absolute bottom-full z-(--orb-z-tooltip) mb-1',
          props.align === 'start' ? 'left-0' : 'left-1/2 -translate-x-1/2',
          'whitespace-nowrap rounded-orb-sm bg-orb-text px-orb-2 py-orb-1 text-orb-xs font-medium text-orb-bg opacity-0',
          'transition-[opacity,visibility] duration-orb-1',
          dismissed()
            ? 'hidden'
            : 'group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 group-hover:delay-500',
        ]}
      >
        {props.text}
        <Show when={props.keys}>
          <kbd class="ml-orb-2 font-orb opacity-70">{props.keys}</kbd>
        </Show>
      </span>
    </span>
  );
}
