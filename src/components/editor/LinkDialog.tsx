// Words and the address behind them. For a new link and an existing one.
import { Show, createSignal, onSettled } from 'solid-js';

import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { wholeAddress } from './address';
import type { LinkAt } from './view';

export function LinkDialog(props: {
  link: LinkAt;
  onSave: (text: string, href: string) => void;
  onClose: () => void;
}) {
  let body!: HTMLDivElement;
  const [text, setText] = createSignal(() => props.link.text);
  const [href, setHref] = createSignal(() => props.link.href);
  const [refused, setRefused] = createSignal(false);
  const save = () => {
    const address = wholeAddress(href());
    if (!address) return void setRefused(true);
    props.onSave(text().trim() || href().trim(), address);
  };
  onSettled(() => {
    const dialog = body.closest('dialog')!;
    // The keys and the focus answer this, and not the card or panel under it.
    dialog.addEventListener('focusout', (event) => event.stopPropagation());
    dialog.addEventListener('keydown', (event) => {
      event.stopPropagation();
      // Not a form: the box may be inside one, and Enter would send that.
      if (event.key !== 'Enter' || event.isComposing) return;
      if (!(event.target instanceof HTMLInputElement)) return;
      event.preventDefault();
      save();
    });
    // The words are there already: the address is what is missing.
    if (props.link.text) body.querySelectorAll('input')[1]?.focus();
  });
  return (
    <Dialog
      open
      title={props.link.href ? 'Edit link' : 'Add a link'}
      onClose={props.onClose}
      actions={
        <>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save</Button>
        </>
      }
    >
      <div ref={body} class="flex flex-col gap-orb-3">
        <Field label="Text">
          <Input value={text()} onInput={setText} autocomplete="off" />
        </Field>
        <Field label="Link">
          <Input
            value={href()}
            onInput={(value) => {
              setRefused(false);
              setHref(value);
            }}
            invalid={refused()}
            inputmode="url"
            autocomplete="off"
            placeholder="https://"
          />
        </Field>
        <Show when={refused()}>
          <p role="alert" class="text-orb-xs text-orb-danger">
            This is not a web address.
          </p>
        </Show>
      </div>
    </Dialog>
  );
}
