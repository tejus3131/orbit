import { expect, it } from 'vitest';
import { render } from '@solidjs/testing-library';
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
