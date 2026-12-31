// The one confirmation (ADR-0047): same place, same buttons, same words
// everywhere. It opens on the safe button, or on the field to type in.
import type { JSX } from '@solidjs/web';
import { For, Show, createSignal, onSettled } from 'solid-js';

import type { Question } from '../../lib/confirm';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Field, Input } from './Input';

export function ConfirmDialog(
  props: Question & {
    onClose: () => void;
    /** A choice that belongs to the question, above its words. */
    children?: JSX.Element;
    /** That choice is still missing. */
    unready?: boolean;
  },
) {
  const offline = useOffline();
  const [typed, setTyped] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let gone = false;
  let form!: HTMLFormElement;
  // Esc and a press here answer the question only: not the card, menu or panel
  // under it, which listen on the document.
  onSettled(() => {
    const dialog = form.closest('dialog');
    for (const kind of ['keydown', 'mousedown', 'pointerdown']) {
      dialog?.addEventListener(kind, (event) => event.stopPropagation());
    }
  });

  const blocked = () =>
    (offline() && !props.offline) ||
    Boolean(props.unready) ||
    (props.typed !== undefined && typed().trim() !== props.typed.trim());
  const close = () => {
    gone = true;
    props.onClose();
  };
  const go = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy() || blocked()) return;
    setError(null);
    try {
      const work = props.run();
      if (work instanceof Promise) {
        setBusy(true);
        await work;
      }
      if (!gone) close();
    } catch (cause) {
      const message = errorMessage(cause, 'That did not work. Try again.');
      // Dismissed while it ran: say it where it can still be seen.
      if (gone) showToast({ message, tone: 'danger' });
      else setError(message);
      setBusy(false);
    }
  };

  return (
    <Dialog open title={props.title} onClose={close}>
      <form ref={form} class="flex flex-col gap-orb-3" onSubmit={(event) => void go(event)}>
        {props.children}
        <p>{props.body}</p>
        <Show when={props.items?.length}>
          <ul class="list-disc pl-orb-5">
            <For each={props.items}>{(item) => <li>{item}</li>}</For>
          </ul>
        </Show>
        <Show when={props.note}>
          <p class="text-orb-text-2">{props.note}</p>
        </Show>
        <Show when={props.typed}>
          {(word) => (
            <Field label={`Type “${word()}” to confirm`}>
              <Input value={typed()} autocomplete="off" onInput={setTyped} />
            </Field>
          )}
        </Show>
        <Show when={error()}>
          <p role="alert" class="text-orb-sm text-orb-danger">
            {error()}
          </p>
        </Show>
        <Show when={!props.offline}>
          <OfflineNote />
        </Show>
        <div class="flex justify-end gap-orb-2">
          <Button variant="ghost" onClick={close}>
            {props.keep ?? 'Cancel'}
          </Button>
          <Button type="submit" variant="danger" busy={busy()} disabled={blocked()}>
            {props.action}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
