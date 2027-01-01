// A section of the left pane: its name, and a plus for a new one.
import { Show } from 'solid-js';

import { useOffline } from '../../lib/use-offline';
import { IconButton } from '../ui/Button';

export function SectionHead(props: {
  title: string;
  /** The page with all of it. */
  href?: string;
  add?: string;
  onAdd?: () => void;
}) {
  const offline = useOffline();
  return (
    <div class="flex min-h-8 items-center justify-between gap-orb-2 pt-orb-3">
      <p class="px-orb-2 text-orb-xs font-medium text-orb-text-3">
        <Show when={props.href} fallback={props.title}>
          {(href) => (
            <a href={href()} class="hover:text-orb-text">
              {props.title}
            </a>
          )}
        </Show>
      </p>
      <Show when={props.add}>
        {(label) => (
          <IconButton
            size="sm"
            icon="plus"
            label={label()}
            title={offline() ? 'Needs a connection' : label()}
            disabled={offline()}
            onClick={() => props.onAdd?.()}
          />
        )}
      </Show>
    </div>
  );
}
