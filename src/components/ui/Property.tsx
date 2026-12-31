// One fact about a thing and the control that changes it: "Priority  High". The
// label column is the same width everywhere, so the values line up; a control in
// it is quiet (`Select quiet`, `Picker`) until the pointer is on it. A quiet control
// reaches a little into the gap, so its words start where plain text would.
import type { ParentProps } from 'solid-js';

export function PropertyList(props: ParentProps) {
  return <dl class="flex flex-col gap-orb-1 text-orb-md">{props.children}</dl>;
}

export function Property(props: ParentProps & { label: string }) {
  return (
    <div class="grid min-h-(--orb-control-md) grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-x-orb-2 pointer-coarse:min-h-11">
      <dt class="flex h-(--orb-control-md) items-center text-orb-text-2 pointer-coarse:h-11">
        {props.label}
      </dt>
      <dd class="flex min-h-(--orb-control-md) min-w-0 flex-wrap items-center gap-orb-1 text-orb-text pointer-coarse:min-h-11 [&>[data-quiet]:first-child]:-ml-orb-2">
        {props.children}
      </dd>
    </div>
  );
}
