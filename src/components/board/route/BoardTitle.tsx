// The board's name at the end of the trail in the top bar (ADR-0065). Who may
// edit the board renames it there.
import { Show } from 'solid-js';

import { Input } from '../../ui/Input';
import { FOCUS } from '../../ui/styles';

export function BoardTitle(props: {
  name: string;
  canEdit: boolean;
  renaming: boolean;
  setRenaming: (value: boolean) => void;
  rename: (name: string) => void;
}) {
  return (
    <Show
      when={!props.renaming}
      fallback={
        <form
          class="flex w-64 max-w-full items-center"
          onSubmit={(event) => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
            if (name) props.rename(name);
            props.setRenaming(false);
          }}
        >
          <Input
            name="name"
            value={props.name}
            aria-label="Board name"
            autofocus
            onBlur={() => props.setRenaming(false)}
          />
        </form>
      }
    >
      <h1 class="flex min-w-0 text-orb-md font-medium text-orb-text" aria-current="page">
        <Show when={props.canEdit} fallback={<span class="truncate">{props.name || '…'}</span>}>
          <button
            type="button"
            class={`-mx-orb-1 min-h-8 min-w-0 truncate rounded-orb-sm px-orb-1 hover:bg-orb-bg-2 pointer-coarse:min-h-11 ${FOCUS}`}
            title="Rename board"
            onClick={() => props.setRenaming(true)}
          >
            {props.name || '…'}
          </button>
        </Show>
      </h1>
    </Show>
  );
}
