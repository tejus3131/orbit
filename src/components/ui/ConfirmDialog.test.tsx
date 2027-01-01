// The one confirmation (ADR-0047): nothing happens before the yes, and a
// refusal is said where the question was asked.
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { Show, flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ offline: false }));
vi.mock('../../lib/use-offline', () => ({ useOffline: () => () => net.offline }));

import { askFirst, closeQuestion, question } from '../../lib/confirm';
import { dismissToast, toast } from '../../lib/toasts';
import { ConfirmDialog } from './ConfirmDialog';

const ask = (over: Partial<Parameters<typeof askFirst>[0]> = {}) => {
  const run = vi.fn();
  askFirst({ title: 'Delete “Doing”?', body: 'It goes.', action: 'Delete list', run, ...over });
  flush();
  return run;
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string) => {
  fireEvent.click(button(name));
  flush();
};

beforeEach(() => {
  net.offline = false;
  render(() => (
    <Show when={question()}>
      {(asked) => <ConfirmDialog {...asked()} onClose={closeQuestion} />}
    </Show>
  ));
});
afterEach(() => {
  closeQuestion();
  dismissToast();
  cleanup();
});

describe('ConfirmDialog', () => {
  it('does it only after the yes, once, and closes', () => {
    const run = ask();
    expect(screen.getByRole('dialog', { name: 'Delete “Doing”?' })).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
    press('Delete list');
    expect(run).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
  });

  it('Cancel changes nothing', () => {
    const run = ask();
    press('Cancel');
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waits for the answer, then says why it was refused and can try again', async () => {
    let refuse!: (cause: Error) => void;
    const run = ask({
      run: vi.fn(() => new Promise((_, reject) => (refuse = reject))),
    });
    expect(run).not.toHaveBeenCalled();
    press('Delete list');
    expect(button('Delete list').disabled).toBe(true);
    refuse(new Error('It still has open cards'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('It still has open cards'),
    );
    expect(button('Delete list').disabled).toBe(false);
  });

  it('dismissed while it runs, a refusal still shows', async () => {
    let refuse!: (cause: Error) => void;
    ask({ run: () => new Promise((_, reject) => (refuse = reject)) });
    press('Delete list');
    press('Cancel');
    refuse(new Error('It still has open cards'));
    await waitFor(() => expect(toast()?.message).toBe('It still has open cards'));
  });

  it('a word to type keeps the button shut until it is right', () => {
    const run = ask({ typed: 'Acme' });
    const field = screen.getByLabelText('Type “Acme” to confirm');
    expect(button('Delete list').disabled).toBe(true);
    fireEvent.submit(field.closest('form')!);
    expect(run).not.toHaveBeenCalled();
    fireEvent.input(field, { target: { value: 'Acme' } });
    flush();
    press('Delete list');
    expect(run).toHaveBeenCalledOnce();
  });

  it('offline it waits for a connection, unless the action needs none', () => {
    net.offline = true;
    ask();
    expect(button('Delete list').disabled).toBe(true);
    press('Cancel');
    const run = ask({ offline: true });
    press('Delete list');
    expect(run).toHaveBeenCalledOnce();
  });

  it('keys and presses in it do not reach what is under it', () => {
    const under = vi.fn();
    document.addEventListener('keydown', under);
    document.addEventListener('mousedown', under);
    ask();
    fireEvent.keyDown(button('Cancel'), { key: 'Escape' });
    fireEvent.mouseDown(button('Cancel'));
    document.removeEventListener('keydown', under);
    document.removeEventListener('mousedown', under);
    expect(under).not.toHaveBeenCalled();
  });
});
