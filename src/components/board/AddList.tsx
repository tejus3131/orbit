// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';

export function AddList(props: { onAdd: (name: string) => void }) {
  const [open, setOpen] = createSignal(false);
  return (
    <Show
      when={open()}
      fallback={
        <button
          type="button"
          class="h-10 w-72 shrink-0 rounded-orb-lg border border-dashed border-orb-line-2 text-orb-md font-medium text-orb-text-3 hover:bg-orb-bg-1 hover:text-orb-text"
          onClick={() => setOpen(true)}
        >
          + Add list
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
        <input
          name="name"
          aria-label="List name"
          placeholder="List name…"
          autofocus
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        />
        <div class="flex gap-2">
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

/**
 * The card detail drawer — the GitHub-PR experience at card scale: markdown
 * description with preview/edit, #number citations that open cards, and
 * LIVE comments (a small engine over the card's comment stream; new
 * comments arrive by relay instantly and by echo durably, whoever wrote
 * them). Opening a card marks its comments seen.
 */
/** The mentionable handle for a member: first name or email
 *  handle — the exact string @autocomplete inserts and chips validate. */
