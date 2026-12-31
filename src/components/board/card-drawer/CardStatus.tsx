// Where the open card stands, above its tabs: the line its agent keeps, and
// whether the agent waits for a person.
import { Show } from 'solid-js';

import { NeedsYouMark } from '../CardMarks';
import { Button } from '../../ui/Button';

import type { CardView } from '../../../lib/boards';
import type { CardMark } from '../../../lib/card-links';

export function CardStatus(props: {
  card: CardView | undefined;
  canEdit: boolean;
  onMark: (change: CardMark) => void;
}) {
  return (
    <Show when={props.card?.status_line || props.card?.needs_you}>
      <div class="flex shrink-0 flex-wrap items-center gap-orb-2 px-orb-4 pb-orb-2 text-orb-sm text-orb-text-2">
        <Show when={props.card?.needs_you}>
          <NeedsYouMark />
        </Show>
        <span class="min-w-0 flex-1 break-words">{props.card?.status_line}</span>
        <Show when={props.canEdit && props.card?.needs_you}>
          <Button
            variant="ghost"
            size="sm"
            title="A comment or a move clears it too"
            onClick={() => props.onMark({ seen: true })}
          >
            Clear
          </Button>
        </Show>
      </div>
    </Show>
  );
}
