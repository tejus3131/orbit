// A part of the page whose file does not download: the page around it stays,
// the person is told, and opening it again asks for the file again.
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';
import { createSignal, lazy, Show } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';

import { LazyPanel } from './LazyPanel';
import { __resetErrorReportingForTests } from '../lib/errors/report';
import { dismissToast, toast } from '../lib/toasts';

afterEach(() => {
  cleanup();
  dismissToast();
  __resetErrorReportingForTests();
});

it('closes the part, says so, and works on the next try', async () => {
  const file = vi
    .fn<() => Promise<{ default: () => string }>>()
    .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
    .mockResolvedValue({ default: () => 'The panel' });
  const Panel = lazy(file);
  function Board() {
    const [open, setOpen] = createSignal(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Show when={open()}>
          <LazyPanel name="test" route="board" what="the panel" onFail={() => setOpen(false)}>
            <Panel />
          </LazyPanel>
        </Show>
      </>
    );
  }
  const { getByRole, findByText } = render(() => <Board />);
  fireEvent.click(getByRole('button'));
  await waitFor(() => expect(toast()?.message).toContain('Couldn’t open the panel'));
  fireEvent.click(getByRole('button'));
  expect(await findByText('The panel')).toBeInTheDocument();
});

it('a part nobody asked for fails without a word', async () => {
  const Panel = lazy<() => string>(() => Promise.reject(new Error('gone')));
  const { getByText, container } = render(() => (
    <>
      <p>The board</p>
      <LazyPanel name="test" route="board" waiting={<i>…</i>}>
        <Panel />
      </LazyPanel>
    </>
  ));
  await waitFor(() => expect(container.querySelector('i')).toBeNull());
  expect(getByText('The board')).toBeInTheDocument();
  expect(toast()).toBeNull();
});
