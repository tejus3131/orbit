import { expect, it, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import { Show, createSignal, flush } from 'solid-js';

import { Dialog } from './Dialog';

it('gives focus back to the trigger when an open dialog is removed', async () => {
  const [open, setOpen] = createSignal(false);
  const view = render(() => (
    <>
      <button type="button">Edit</button>
      <Show when={open()}>
        <Dialog open title="Edit" onClose={() => setOpen(false)}>
          <input aria-label="Name" />
        </Dialog>
      </Show>
    </>
  ));
  const trigger = view.getByRole('button', { name: 'Edit' });
  trigger.focus();
  setOpen(true);
  flush();
  view.getByLabelText('Name').focus();
  setOpen(false);
  flush();
  await Promise.resolve();
  expect(document.activeElement).toBe(trigger);
});

it('stays open until it is answered when it is required', () => {
  const close = vi.fn();
  const view = render(() => (
    <Dialog open required title="Agree" onClose={close}>
      <button type="button">Yes</button>
    </Dialog>
  ));
  const dialog = view.getByRole('dialog');
  expect(view.queryByRole('button', { name: 'Close' })).toBeNull();
  fireEvent.click(dialog, { clientX: 900, clientY: 900 });
  expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
  expect(close).not.toHaveBeenCalled();
});
