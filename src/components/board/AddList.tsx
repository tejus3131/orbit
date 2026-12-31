// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Input } from '../ui/Input';
import { FOCUS } from '../ui/styles';

export function AddList(props: { onAdd: (name: string) => void }) {
  const [open, setOpen] = createSignal(false);
  return (
    <Show
      when={open()}
      fallback={
        <button
          type="button"
          class={`flex h-10 w-72 shrink-0 items-center gap-orb-2 rounded-orb-lg bg-orb-bg-1 px-orb-3 text-orb-md font-medium text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:h-11 ${FOCUS}`}
          onClick={() => setOpen(true)}
        >
          <Icon name="plus" />
          Add list
        </button>
      }
    >
      <form
        class="flex w-72 shrink-0 flex-col gap-orb-2 rounded-orb-lg bg-orb-bg-1 p-orb-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = String(new FormData(form).get('name') ?? '').trim();
          if (name) props.onAdd(name);
          form.reset();
          setOpen(false);
        }}
      >
        <Input
          name="name"
          aria-label="List name"
          placeholder="List name…"
          autofocus
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        />
        <div class="flex gap-orb-2">
          <Button type="submit" size="sm">
            Add list
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </Show>
  );
}
