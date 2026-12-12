// Adding cards by keyboard (W4): Enter creates and keeps the box for the
// next one, Ctrl/⌘+Enter creates and opens it, Esc leaves. Unfinished text
// is kept per list for this tab, so closing, going offline or refreshing
// loses nothing.
import { createSignal } from 'solid-js';

import { Button, IconButton } from '../ui/Button';
import { Textarea } from '../ui/Input';

const draftKey = (listId: string) => `orb-draft:add-card:${listId}`;

function readDraft(listId: string): string {
  try {
    return sessionStorage.getItem(draftKey(listId)) ?? '';
  } catch {
    return '';
  }
}

function keepDraft(listId: string, text: string): void {
  try {
    if (text) sessionStorage.setItem(draftKey(listId), text);
    else sessionStorage.removeItem(draftKey(listId));
  } catch {
    // blocked storage: the draft lasts while the box is open
  }
}

export function QuickAdd(props: {
  listId: string;
  onSubmit: (title: string, open: boolean) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = createSignal(readDraft(props.listId));
  let box: HTMLFormElement | undefined;
  const write = (text: string) => {
    setTitle(text);
    keepDraft(props.listId, text);
  };
  const submit = (open: boolean) => {
    // The field, not the signal: a signal write lags the keystroke.
    const field = box?.querySelector('textarea');
    const text = field?.value.trim() ?? '';
    if (!field || !text) return;
    field.value = '';
    write('');
    props.onSubmit(text, open);
    if (!open) field.focus();
  };
  return (
    <form
      ref={(el) => {
        box = el;
      }}
      class="flex flex-col gap-orb-2 p-orb-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
    >
      <Textarea
        name="title"
        rows={2}
        aria-label="Card title"
        placeholder="Card title…"
        autofocus
        value={title()}
        onInput={write}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            submit(event.metaKey || event.ctrlKey);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            props.onClose();
          }
        }}
      />
      <div class="flex items-center gap-orb-2">
        <Button type="submit" size="sm">
          Add
        </Button>
        <IconButton icon="x" label="Stop adding" size="sm" onClick={() => props.onClose()} />
      </div>
    </form>
  );
}
