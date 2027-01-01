// Dialog and Sheet on the native <dialog>: the browser traps focus, returns
// it on close and handles Esc. A dialog decides something; a sheet holds
// more, from the right.
import type { JSX } from '@solidjs/web';
import { Show, createEffect, createUniqueId, onCleanup } from 'solid-js';

import { IconButton } from './Button';

type ModalProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: JSX.Element;
  actions?: JSX.Element;
  /** It must be answered: no Close, and Esc or a click beside it does nothing. */
  required?: boolean;
};

function Modal(props: ModalProps & { class: string }) {
  const titleId = createUniqueId();
  let dialog!: HTMLDialogElement;
  let opener: HTMLElement | null = null;
  // A dialog wrapped in <Show> goes away while still open: the browser only
  // gives focus back on close, so close it and hand focus back ourselves.
  onCleanup(() => {
    if (!dialog?.hasAttribute('open')) return;
    const back = opener;
    dialog.close?.();
    queueMicrotask(() => {
      if (back?.isConnected) back.focus();
    });
  });
  createEffect(
    () => props.open,
    (open) => {
      if (open === dialog.hasAttribute('open')) return;
      // jsdom has no modal dialog; the attribute is what the tests read.
      if (open) {
        opener = document.activeElement as HTMLElement | null;
        if (dialog.showModal) dialog.showModal();
        else dialog.setAttribute('open', '');
      } else if (dialog.close) dialog.close();
      else dialog.removeAttribute('open');
    },
  );
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      class={[
        'flex-col gap-orb-4 border border-orb-line bg-orb-surface-3 p-orb-5 text-orb-text shadow-orb-3 open:flex',
        props.class,
      ]}
      onCancel={(event) => {
        if (props.required && event.target === dialog) event.preventDefault();
      }}
      onClose={() => {
        if (!props.open) return;
        // A browser lets a second Esc through whatever the page says.
        if (props.required) dialog.showModal?.();
        else props.onClose();
      }}
      // The backdrop and the dialog's own padding both target the dialog;
      // only a click outside its box is the backdrop.
      onClick={(event) => {
        if (props.required || event.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) props.onClose();
      }}
    >
      <h2 id={titleId} class="pr-orb-6 text-orb-lg font-semibold">
        {props.title}
      </h2>
      {/* The inset keeps focus rings from being clipped by the scroll box. */}
      <div class="-m-1 min-h-0 flex-1 overflow-y-auto p-1 text-orb-md">{props.children}</div>
      <Show when={props.actions}>
        <div class="flex justify-end gap-orb-2">{props.actions}</div>
      </Show>
      {/* Last in the page, so opening focuses the first field, not Close. */}
      <Show when={!props.required}>
        <span class="absolute top-orb-4 right-orb-4">
          <IconButton icon="x" label="Close" onClick={() => props.onClose()} />
        </span>
      </Show>
    </dialog>
  );
}

export function Dialog(props: ModalProps & { size?: 'sm' | 'md' | 'lg' }) {
  return (
    <Modal
      {...props}
      class={`orb-dialog m-auto text-left rounded-orb-lg ${
        {
          sm: 'w-[min(400px,calc(100vw-32px))]',
          md: 'w-[min(560px,calc(100vw-32px))]',
          lg: 'w-[min(960px,calc(100vw-32px))]',
        }[props.size ?? 'sm']
      }`}
    />
  );
}

export function Sheet(props: ModalProps) {
  return (
    <Modal
      {...props}
      class="orb-sheet my-0 mr-0 ml-auto h-dvh max-h-dvh w-[min(440px,100vw)] rounded-l-orb-lg"
    />
  );
}
