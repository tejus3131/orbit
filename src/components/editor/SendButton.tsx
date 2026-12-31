// Send, or Save, for a text box where Enter does the same. Its hint is the one
// place that names the keys.
import { createUniqueId } from 'solid-js';

import { Button } from '../ui/Button';

export function SendButton(props: { label: 'Send' | 'Save'; disabled: boolean }) {
  const id = createUniqueId();
  return (
    <span class="group/send relative inline-flex">
      <Button type="submit" size="sm" disabled={props.disabled} aria-describedby={id}>
        {props.label}
      </Button>
      {/* From the right edge: the button sits at the edge of its panel. */}
      <span
        id={id}
        role="tooltip"
        class="pointer-events-none invisible absolute right-0 bottom-full z-(--orb-z-tooltip) mb-1 rounded-orb-sm bg-orb-text px-orb-2 py-orb-1 text-right text-orb-xs font-medium whitespace-nowrap text-orb-bg opacity-0 transition-[opacity,visibility] duration-orb-1 group-focus-within/send:visible group-focus-within/send:opacity-100 group-hover/send:visible group-hover/send:opacity-100 group-hover/send:delay-500"
      >
        {props.label} <kbd class="font-orb opacity-70">Enter</kbd>
        <br />
        New line <kbd class="font-orb opacity-70">Shift+Enter</kbd>
      </span>
    </span>
  );
}
