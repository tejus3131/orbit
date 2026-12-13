// The card's head: its number, its title (edited in place, saved on leaving
// or Enter), a quiet "Saved", Finish and Close.
import { Show, createEffect, createSignal } from 'solid-js';

import { Button, IconButton } from '../../ui/Button';
import { FOCUS } from '../../ui/styles';
import type { CardView } from '../../../lib/boards';

export function CardHeader(props: {
  card: CardView | undefined;
  canEdit: boolean;
  saved: boolean;
  /** False when the rename could not be sent. */
  onRename: (title: string) => boolean;
  onTitleDraft: (title: string | null) => void;
  onResolve: (resolved: boolean) => void;
  onClose: () => void;
}) {
  // Follows the live title, so a rename by anyone shows at once; typing
  // holds its own text until it is saved. (The drawer is keyed by card.)
  const [draft, setDraft] = createSignal<string | null>(null);
  let field: HTMLTextAreaElement | undefined;
  const type = (title: string | null) => {
    setDraft(title);
    props.onTitleDraft(title);
  };
  const save = (value: string) => {
    // Offline the field turns read only under the caret: keep what was typed.
    if (!props.canEdit) return;
    // A title is one line, whatever was pasted.
    const title = value.replace(/\s*[\r\n]+\s*/g, ' ').trim();
    if (title && title !== props.card?.title && !props.onRename(title)) return;
    type(null);
  };
  // …and send it once editing is back.
  createEffect(
    () => props.canEdit,
    (canEdit) => {
      const pending = draft();
      if (canEdit && pending !== null && document.activeElement !== field) save(pending);
    },
  );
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
          ref={(el) => {
            field = el;
          }}
          data-orb=""
          aria-label="Title"
          rows={1}
          value={draft() ?? props.card?.title ?? ''}
          class={`-mx-1.5 field-sizing-content resize-none rounded-orb-sm border border-transparent bg-transparent px-1.5 text-orb-lg font-semibold text-orb-text hover:border-orb-line ${FOCUS}`}
          onInput={(event) => type(event.currentTarget.value)}
          onBlur={(event) => save(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
        />
      </Show>
    </div>
  );
}
