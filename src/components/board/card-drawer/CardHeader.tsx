// The card's head: its number, its title (edited in place, saved on leaving
// or Enter), a quiet "Saved", Finish and Close.
import { Show } from 'solid-js';

import { Button, IconButton } from '../../ui/Button';
import { FOCUS } from '../../ui/styles';
import type { CardView } from '../../../lib/boards';

export function CardHeader(props: {
  card: CardView | undefined;
  canEdit: boolean;
  saved: boolean;
  /** What is typed and not yet saved; null follows the live title. */
  draft: string | null;
  /** The draft was not sent (offline, or a teammate renamed the card). */
  held: boolean;
  onType: (title: string) => void;
  onSave: (explicit: boolean) => void;
  onDiscard: () => void;
  onResolve: (resolved: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div class="flex shrink-0 flex-col gap-orb-2 px-orb-4 pt-orb-3">
      <div class="flex items-center gap-orb-2 text-orb-xs text-orb-text-3">
        <Show when={props.card?.number}>
          {(number) => <span class="tabular-nums">#{number()}</span>}
        </Show>
        <Show when={props.card?.resolved_at}>
          <span
            class="rounded-orb-full bg-orb-success-tint px-orb-2 py-0.5 font-medium text-orb-success"
            title="Hidden from the board — reopen to bring it back"
          >
            Finished
          </span>
        </Show>
        <span class="ml-auto" role="status">
          {props.saved ? 'Saved' : ''}
        </span>
        <Show when={props.canEdit}>
          <Button
            variant="secondary"
            size="sm"
            title={
              props.card?.resolved_at
                ? 'Bring this card back to the board'
                : 'Hide this card from the board — nothing is deleted'
            }
            onClick={() => props.onResolve(!props.card?.resolved_at)}
          >
            {props.card?.resolved_at ? 'Reopen' : 'Finish'}
          </Button>
        </Show>
        <IconButton
          icon="x"
          label="Close"
          title="Close"
          size="sm"
          onClick={() => props.onClose()}
        />
      </div>
      <Show
        when={props.canEdit}
        fallback={
          <h2 class="break-words text-orb-lg font-semibold text-orb-text">
            {props.card?.title ?? '…'}
          </h2>
        }
      >
        <textarea
          data-orb=""
          aria-label="Title"
          rows={1}
          value={props.draft ?? props.card?.title ?? ''}
          class={`-mx-1.5 field-sizing-content resize-none rounded-orb-sm border border-transparent bg-transparent px-1.5 text-orb-lg font-semibold text-orb-text hover:border-orb-line ${FOCUS}`}
          onInput={(event) => props.onType(event.currentTarget.value)}
          onBlur={() => props.onSave(false)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            props.onSave(true);
            event.currentTarget.blur();
          }}
        />
      </Show>
      <Show when={props.held}>
        <div
          role="alert"
          class="rounded-orb-sm bg-orb-warning-tint p-orb-2 text-orb-sm text-orb-text"
        >
          <p>
            Your title “{props.draft}” isn’t saved. The card is now “{props.card?.title}”.
          </p>
          <Show when={props.canEdit}>
            <div class="flex gap-orb-2 pt-orb-1">
              <Button variant="secondary" size="sm" onClick={() => props.onSave(true)}>
                Use mine
              </Button>
              <Button
                variant="ghost"
                size="sm"
                // A press must not blur the title first (that saves it).
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onDiscard()}
              >
                Discard
              </Button>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
